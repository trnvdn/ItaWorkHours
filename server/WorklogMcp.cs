using System.ComponentModel;
using System.Globalization;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol;
using ModelContextProtocol.Server;

namespace ItaWorkHours;

public static class WorklogMcp
{
    public static async Task Run(string database)
    {
        var builder = Host.CreateApplicationBuilder([]);
        builder.Logging.ClearProviders();
        var connection = new SqliteConnectionStringBuilder
        {
            DataSource = Path.GetFullPath(database), Mode = SqliteOpenMode.ReadWrite
        }.ToString();
        builder.Services.AddDbContextFactory<WorkspaceDb>(options => options.UseSqlite(connection));
        builder.Services.AddMcpServer().WithStdioServerTransport().WithTools<WorklogTools>();
        await builder.Build().RunAsync();
    }
}

public sealed record JournalMapping(string JournalId = "journal", string TaskField = "task",
    string StartField = "start", string EndField = "end");

public sealed record WorklogReplacement(string Id, int Version, Dictionary<string, JsonElement> Values);

[McpServerToolType]
public sealed class WorklogTools(IDbContextFactory<WorkspaceDb> database)
{
    [McpServerTool(Name = "get_worklog_schema", ReadOnly = true)]
    [Description("Read entity IDs and field IDs, types, required flags and relation targets from the local workspace.")]
    public async Task<string> Schema(CancellationToken cancellationToken)
    {
        await using var db = await database.CreateDbContextAsync(cancellationToken);
        var entities = await db.Entities.AsNoTracking().ToListAsync(cancellationToken);
        return WorkspaceJson.Write(entities.Select(row => row.ToDto()).Select(entity =>
            new { entity.Id, entity.Definition.Name, entity.Definition.TitleFieldId, entity.Definition.Fields }));
    }

    [McpServerTool(Name = "find_worklog_tasks", ReadOnly = true)]
    [Description("Find tasks by exact code or resolve task IDs from journal relations. Supply exactly one of code and recordIds. Returns IDs, codes and titles.")]
    public async Task<string> FindTasks(string? code = null, string entityId = "tasks", string codeField = "code",
        string[]? recordIds = null, CancellationToken cancellationToken = default)
    {
        Check(!string.IsNullOrWhiteSpace(code) ^ recordIds is { Length: > 0 },
            "Вкажіть код задачі або список ідентифікаторів.");
        await using var db = await database.CreateDbContextAsync(cancellationToken);
        var row = await db.Entities.FindAsync([entityId], cancellationToken);
        var definition = row?.ToDto().Definition ?? throw new McpException("Сутність задач не знайдено.");
        Check(definition.Fields.Any(field => field.Id == codeField && field.Type is "text" or "number"),
            "Вкажіть ідентифікатор текстового або числового поля з кодом.");
        var rows = await db.Records.AsNoTracking().Where(item => item.EntityId == entityId).ToListAsync(cancellationToken);
        return WorkspaceJson.Write(rows.Select(item => item.ToDto()).Where(item => recordIds is { Length: > 0 }
            ? recordIds.Contains(item.Id)
            : string.Equals(item.Values.GetValueOrDefault(codeField).ToString().Trim(), code!.Trim(), StringComparison.OrdinalIgnoreCase))
            .Select(item => new { item.Id, Code = item.Values.TryGetValue(codeField, out var value) ? value : (JsonElement?)null,
                Title = item.Values.GetValueOrDefault(definition.TitleFieldId).ToString() }));
    }

    [McpServerTool(Name = "read_worklog", ReadOnly = true)]
    [Description("Read journal entries overlapping [from, to) in local wall time YYYY-MM-DDTHH:mm, without an offset. Use the system time zone of the computer running ITA WorkHours. Read all tasks in the interval to plan around occupied time.")]
    public async Task<string> Read(string from, string to, JournalMapping? mapping = null,
        CancellationToken cancellationToken = default)
    {
        var window = Interval(from, to);
        mapping ??= new();
        await using var db = await database.CreateDbContextAsync(cancellationToken);
        await LoadJournal(db, mapping, cancellationToken);
        var rows = await db.Records.AsNoTracking().Where(row => row.EntityId == mapping.JournalId).ToListAsync(cancellationToken);
        return WorkspaceJson.Write(rows.Select(row => row.ToDto())
            .Select(row => (row, span: ExistingSpan(row.Values, mapping)))
            .Where(result => result.span is not null)
            .Select(result => (result.row, span: result.span!.Value))
            .Where(result => Overlaps(window, result.span)).OrderBy(result => result.span.Start)
            .Select(result => result.row));
    }

    [McpServerTool(Name = "append_worklog", Destructive = false, Idempotent = true)]
    [Description("Append up to 100 approved journal entries atomically. Each values object uses schema field IDs, a task record ID, and local start/end strings YYYY-MM-DDTHH:mm. Exact retries return existing IDs; overlapping entries are rejected. The app marks every entry as written through MCP. Does not edit existing records.")]
    public async Task<string> Append(Dictionary<string, JsonElement>[] entries, JournalMapping? mapping = null,
        CancellationToken cancellationToken = default)
        => await Write(entries, [], mapping ?? new(), null, null, cancellationToken);

    [McpServerTool(Name = "replace_worklog", Destructive = true)]
    [Description("Atomically apply approved journal replacements and additions. Each replacement supplies the original ID, version and a values patch. The task is preserved and the new interval must be inside the original. Entries transferred to ITA cannot be replaced; entries written through MCP can be replaced only if the user allows it in the app settings. The app marks every replaced or added entry as written through MCP. Never deletes records.")]
    public async Task<string> Replace(WorklogReplacement[] replacements, Dictionary<string, JsonElement>[] entries,
        JournalMapping? mapping = null, string? transferredField = null, string? generatedField = null,
        CancellationToken cancellationToken = default)
    {
        Check(replacements is { Length: > 0 }, "Передайте записи для заміни.");
        return await Write(entries, replacements, mapping ?? new(), transferredField, generatedField, cancellationToken);
    }

    private async Task<string> Write(Dictionary<string, JsonElement>[] entries, WorklogReplacement[] replacements,
        JournalMapping mapping, string? transferredField, string? generatedField, CancellationToken cancellationToken)
    {
        Check(entries is not null && replacements is not null &&
            entries.Length + replacements.Length is > 0 and <= 100 &&
            entries.All(entry => entry is not null) &&
            replacements.All(entry => entry?.Values is not null && !string.IsNullOrWhiteSpace(entry.Id)),
            "Передайте від 1 до 100 операцій.");
        await using var db = await database.CreateDbContextAsync(cancellationToken);
        db.ChangeSource = "mcp";
        // Після оновлення EXE конектор може запуститися раніше за застосунок. Чужий файл без наших міграцій не чіпаємо.
        if ((await db.Database.GetPendingMigrationsAsync(cancellationToken)).Any())
        {
            Check((await db.Database.GetAppliedMigrationsAsync(cancellationToken)).Any(), "Це не база ITA WorkHours. Перевірте шлях до неї в налаштуваннях конектора.");
            await db.Database.MigrateAsync(cancellationToken);
        }
        await using var tx = await db.Database.BeginTransactionAsync(cancellationToken);
        var definition = await LoadJournal(db, mapping, cancellationToken);
        var records = (await db.Records.AsNoTracking().ToListAsync(cancellationToken))
            .Select(row => row.ToDto()).ToDictionary(row => row.Id);
        var occupied = records.Values.Where(row => row.EntityId == mapping.JournalId)
            .Select(row => (row, span: ExistingSpan(row.Values, mapping)))
            .Where(result => result.span is not null)
            .Select(result => (result.row, span: result.span!.Value)).ToList();
        var result = new List<object>();
        var pending = new List<(WorklogReplacement Request, Dictionary<string, JsonElement> Values,
            (DateTime Start, DateTime End) Span)>();
        generatedField = ResolveFlag(definition, generatedField, "generated");
        var editGenerated = false;
        if (replacements!.Length > 0)
        {
            editGenerated = WorkspaceJson.Read<WorkspacePreferences>((await db.Preferences.AsNoTracking().SingleAsync(cancellationToken)).Settings).McpEditGenerated;
            transferredField = ResolveFlag(definition, transferredField, "transferred");
            Check(transferredField is not null && transferredField != generatedField,
                "Для заміни потрібне однозначне поле ознаки перенесення в ITA.");
            Check(replacements.Select(item => item.Id).Distinct().Count() == replacements.Length,
                "Один запис можна замінити лише один раз у пакеті.");
        }
        foreach (var request in replacements)
        {
            Check(records.TryGetValue(request.Id, out var original) && original.EntityId == mapping.JournalId &&
                original.Version == request.Version, "Запис змінився. Перечитайте журнал.");
            var oldValues = original!.Values;
            Check(!WorkspaceRules.Blank(oldValues.GetValueOrDefault(mapping.TaskField)),
                "Запис для заміни має бути пов’язаний із задачею.");
            bool Marked(string? field) => field is not null && oldValues.GetValueOrDefault(field).ValueKind == JsonValueKind.True;
            Check(!Marked(transferredField) && !Marked("transferred"),
                "Запис передано в ITA, тому змінити його не можна. Спершу користувач має зняти позначку «Передано в ITA» і зберегти запис у застосунку.");
            Check(editGenerated || !Marked(generatedField) && !Marked("generated"),
                "Запис внесено через MCP, а змінювати такі записи не дозволено. Користувач може ввімкнути «Дозволити MCP змінювати записи, внесені через MCP» у налаштуваннях застосунку.");
            var protectedFields = new[] { transferredField, generatedField, "transferred", "generated" };
            Check(!protectedFields.OfType<string>().Any(request.Values.ContainsKey) &&
                !request.Values.ContainsKey(mapping.TaskField),
                "Зміна задачі й захисних ознак під час заміни заборонена.");
            var merged = new Dictionary<string, JsonElement>(oldValues);
            foreach (var pair in request.Values) merged[pair.Key] = pair.Value;
            if (generatedField is not null) merged[generatedField] = WorkspaceJson.Element(true);
            var values = Validate(definition, merged, records);
            var previous = Span(oldValues, mapping);
            var span = Span(values, mapping);
            Check(span.Start >= previous.Start && span.End <= previous.End,
                "Оновлений інтервал має бути в межах початкового.");
            pending.Add((request, values, span));
            occupied.RemoveAll(item => item.row.Id == request.Id);
        }
        foreach (var update in pending)
        {
            Check(!occupied.Any(item => Overlaps(update.Span, item.span)), "Оновлений інтервал перетинається з журналом.");
            var row = (await db.Records.FindAsync([update.Request.Id], cancellationToken))!;
            row.Values = WorkspaceJson.Write(update.Values);
            row.Version++;
            occupied.Add((row.ToDto(), update.Span));
            result.Add(new { row.Id, Updated = true });
        }
        foreach (var input in entries!)
        {
            var marked = new Dictionary<string, JsonElement>(input);
            if (generatedField is not null) marked[generatedField] = WorkspaceJson.Element(true);
            var values = Validate(definition, marked, records);
            Check(values.ContainsKey(mapping.TaskField), "Вкажіть пов’язану задачу для кожного запису.");
            var span = Span(values, mapping);
            var exact = occupied.Find(item => item.span == span && SameValues(values, item.row.Values, generatedField));
            if (exact.row is not null)
            {
                result.Add(new { exact.row.Id, Created = false });
                continue;
            }
            Check(!occupied.Any(item => Overlaps(span, item.span)), $"Інтервал {span.Start:yyyy-MM-dd HH:mm}–{span.End:yyyy-MM-dd HH:mm} перетинається з журналом.");
            var row = new RecordRow { Id = Guid.NewGuid().ToString("N"), EntityId = mapping.JournalId,
                Values = WorkspaceJson.Write(values), CreatedAt = DateTime.UtcNow };
            db.Records.Add(row);
            occupied.Add((row.ToDto(), span));
            result.Add(new { row.Id, Created = true });
        }
        var changed = await db.SaveChangesAsync(cancellationToken);
        await tx.CommitAsync(cancellationToken);
        if (changed > 0) WorkspaceChanges.Notify(db);
        return WorkspaceJson.Write(result);
    }

    private static Dictionary<string, JsonElement> Validate(EntityDefinition definition,
        Dictionary<string, JsonElement> values, Dictionary<string, RecordDto> records)
    {
        try { return WorkspaceRules.ValidateValues(definition, values, records); }
        catch (WorkspaceException error) { throw new McpException(error.Message); }
    }

    private static string? ResolveFlag(EntityDefinition definition, string? field, string fallback)
    {
        if (field is null)
            return definition.Fields.Any(item => item.Id == fallback && item.Type == "boolean") ? fallback : null;
        Check(definition.Fields.Any(item => item.Id == field && item.Type == "boolean"),
            "Ідентифікатор захисної ознаки має вказувати на поле типу boolean.");
        return field;
    }

    private static async Task<EntityDefinition> LoadJournal(WorkspaceDb db, JournalMapping mapping, CancellationToken token)
    {
        var row = await db.Entities.FindAsync([mapping.JournalId], token);
        var definition = row?.ToDto().Definition ?? throw new McpException("Сутність журналу не знайдено.");
        Check(mapping.StartField != mapping.EndField &&
            definition.Fields.Any(f => f.Id == mapping.StartField && f.Type == "dateTime") &&
            definition.Fields.Any(f => f.Id == mapping.EndField && f.Type == "dateTime") &&
            definition.Fields.Any(f => f.Id == mapping.TaskField && f.Type == "relation"),
            "Перевірте ідентифікатори полів початку, кінця та одинарного зв’язку із задачею.");
        return definition;
    }

    private static (DateTime Start, DateTime End) Span(Dictionary<string, JsonElement> values, JournalMapping mapping) =>
        Interval(values.GetValueOrDefault(mapping.StartField).ToString(), values.GetValueOrDefault(mapping.EndField).ToString());

    private static (DateTime Start, DateTime End)? ExistingSpan(Dictionary<string, JsonElement> values, JournalMapping mapping)
    {
        var start = values.GetValueOrDefault(mapping.StartField);
        var end = values.GetValueOrDefault(mapping.EndField);
        return WorkspaceRules.Blank(start) || WorkspaceRules.Blank(end) || start.ToString() == end.ToString()
            ? null : Span(values, mapping);
    }

    private static (DateTime Start, DateTime End) Interval(string start, string end)
    {
        const string format = "yyyy-MM-dd'T'HH:mm";
        if (!DateTime.TryParseExact(start, format, CultureInfo.InvariantCulture, DateTimeStyles.None, out var first) ||
            !DateTime.TryParseExact(end, format, CultureInfo.InvariantCulture, DateTimeStyles.None, out var last) || last <= first)
            throw new McpException("Потрібен додатний інтервал у форматі YYYY-MM-DDTHH:mm.");
        return (first, last);
    }

    private static bool Overlaps((DateTime Start, DateTime End) a, (DateTime Start, DateTime End) b) =>
        a.Start < b.End && b.Start < a.End;

    private static bool SameValues(Dictionary<string, JsonElement> left, Dictionary<string, JsonElement> right, string? ignored) =>
        left.Keys.Union(right.Keys).Where(key => key != ignored).All(key =>
            left.TryGetValue(key, out var a) && right.TryGetValue(key, out var b) && JsonElement.DeepEquals(a, b));

    private static void Check(bool condition, string message)
    {
        if (!condition) throw new McpException(message);
    }
}
