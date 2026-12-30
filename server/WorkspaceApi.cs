using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using static ItaWorkHours.WorkspaceRules;

namespace ItaWorkHours;

internal static class WorkspaceApi
{
    public static void MapWorkspace(this WebApplication app)
    {
        var api = app.MapGroup("/api");
        api.AddEndpointFilter(async (context, next) =>
        {
            try
            {
                var result = await next(context);
                if (!HttpMethods.IsGet(context.HttpContext.Request.Method) &&
                    result is IStatusCodeHttpResult { StatusCode: >= 200 and < 300 })
                    WorkspaceChanges.Notify(context.HttpContext.RequestServices.GetRequiredService<WorkspaceDb>());
                return result;
            }
            catch (WorkspaceException error) { return Results.Problem(detail: error.Message, statusCode: error.Status); }
            catch (DbUpdateConcurrencyException)
            {
                return Results.Problem(detail: "Дані вже змінено. Оновіть сторінку й повторіть дію.", statusCode: 409);
            }
        });

        api.MapGet("/workspace", async (WorkspaceDb db, HttpContext http) =>
        {
            await using var transaction = await db.Database.BeginTransactionAsync();
            var entities = (await db.Entities.AsNoTracking().ToListAsync()).Select(x => x.ToDto()).ToArray();
            var records = (await db.Records.AsNoTracking().OrderByDescending(x => x.CreatedAt).ToListAsync())
                .Select(x => x.ToDto()).ToArray();
            var preferences = await db.Preferences.AsNoTracking().SingleAsync();
            await transaction.CommitAsync();
            http.Response.Headers.CacheControl = "no-store";
            return Results.Ok(new { entities, records, preferences = WorkspaceJson.Read<WorkspacePreferences>(preferences.Settings) });
        });

        api.MapPut("/preferences", async (WorkspacePreferences preferences, WorkspaceDb db) =>
        {
            ValidateAppearance(preferences.Appearance);
            ValidateShortcutBindings(preferences.ShortcutBindings);
            ValidateNonWorkingDays(preferences.NonWorkingDays);
            Require(preferences.DurationFormat is "decimal" or "words" or "combined", "Виберіть формат тривалості.");
            Require(preferences.SidebarMode is "open" or "collapsed" or "hover", "Виберіть режим бічної панелі.");
            Require(preferences.DateInputCheck is "block" or "leave" && preferences.DateInputCorrection is "reject" or "clamp", "Виберіть спосіб перевірки дати.");
            await using var transaction = await db.Database.BeginTransactionAsync();
            var row = await db.Preferences.SingleAsync();
            var stored = WorkspaceJson.Read<WorkspacePreferences>(row.Settings);
            preferences = preferences with { CompactWidth = stored.CompactWidth, ColumnWidths = stored.ColumnWidths };
            row.Settings = WorkspaceJson.Write(preferences);
            await db.SaveChangesAsync();
            await transaction.CommitAsync();
            return Results.Ok(preferences);
        });

        api.MapPut("/preferences/table-layout", async (TableLayoutInput input, WorkspaceDb db) =>
        {
            Require(input.CompactWidth != null || (input.ViewKey is { Length: > 0 and <= 250 } &&
                input.FieldId is { Length: > 0 and <= 120 } && input.Width is >= 96 and <= 2400),
                "Перевірте ширину колонки.");
            await using var transaction = await db.Database.BeginTransactionAsync();
            var row = await db.Preferences.SingleAsync();
            var current = WorkspaceJson.Read<WorkspacePreferences>(row.Settings);
            if (input.CompactWidth is bool compact) current = current with { CompactWidth = compact };
            else
            {
                var widths = current.ColumnWidths ?? [];
                if (!widths.TryGetValue(input.ViewKey!, out var columns)) widths[input.ViewKey!] = columns = [];
                columns[input.FieldId!] = input.Width!.Value;
                current = current with { ColumnWidths = widths };
            }
            row.Settings = WorkspaceJson.Write(current);
            await db.SaveChangesAsync();
            await transaction.CommitAsync();
            return Results.NoContent();
        });

        api.MapPut("/preferences/clock", async (ClockPreference input, WorkspaceDb db) =>
        {
            await using var transaction = await db.Database.BeginTransactionAsync();
            var row = await db.Preferences.SingleAsync();
            var current = WorkspaceJson.Read<WorkspacePreferences>(row.Settings);
            var updated = current with { Use12HourClock = input.Use12HourClock };
            row.Settings = WorkspaceJson.Write(updated);
            await db.SaveChangesAsync();
            await transaction.CommitAsync();
            return Results.Ok(updated);
        });

        api.MapPost("/entities/{id:guid}", (Guid id, EntityInput input, WorkspaceDb db) =>
            SaveEntity(id.ToString("N"), input, db, true));
        api.MapPut("/entities/{id}", (string id, EntityInput input, WorkspaceDb db) => SaveEntity(id, input, db, false));
        api.MapPost("/entities/{entityId}/records", (string entityId, RecordInput input, WorkspaceDb db) =>
            SaveRecord(entityId, Guid.NewGuid().ToString("N"), input, db, true));
        api.MapPut("/entities/{entityId}/records/{id}", (string entityId, string id, RecordInput input, WorkspaceDb db) =>
            SaveRecord(entityId, id, input, db, false));
        api.MapDelete("/entities/{entityId}/records/{id}", DeleteRecord);
        api.MapGet("/entities/{entityId}/records/{id}/references", RecordReferences);
        api.MapGet("/entities/{entityId}/records/{id}/history", RecordHistory);
    }

    private static async Task<IResult> SaveEntity(string id, EntityInput input, WorkspaceDb db, bool create)
    {
        await using var transaction = await db.Database.BeginTransactionAsync();
        var rows = await db.Entities.ToListAsync();
        var row = rows.SingleOrDefault(x => x.Id == id);
        if (!create && row is null) return Results.NotFound();
        Require(!create || row is null, "Сутність із таким ідентифікатором уже існує.", 409);
        if (row is not null) CheckVersion(row.Version, input.Version);

        var definitions = rows.ToDictionary(x => x.Id, x => x.ToDto().Definition);
        var recordRows = await db.Records.ToListAsync();
        var records = recordRows.ToDictionary(x => x.Id, x => x.ToDto());
        var definition = input.Definition ?? throw new WorkspaceException("Вкажіть схему сутності.");
        definitions[id] = definition;
        ValidateDefinition(id, definition, definitions, records);
        foreach (var other in definitions.Where(x => x.Key != id))
            ValidateDefinition(other.Key, other.Value, definitions, records);

        var currentTypes = definition.Fields.ToDictionary(x => x.Id, x => x);
        var oldFields = row?.ToDto().Definition.Fields ?? [];
        foreach (var field in definition.Fields.Where(x => x.Required && x.Type is not ("boolean" or "duration" or "taskDuration")))
        {
            if (oldFields.Any(old => old.Id == field.Id && old.Required)) continue;
            var missing = recordRows.Count(x => x.EntityId == id && Blank(records[x.Id].Values.GetValueOrDefault(field.Id)));
            if (missing > 0)
                throw new WorkspaceException($"Поле «{field.Name}» не можна зробити обов’язковим: записів без значення — {missing}. Заповніть їх або залиште поле необов’язковим.", 409);
        }
        foreach (var recordRow in recordRows.Where(x => x.EntityId == id))
        {
            var values = records[recordRow.Id].Values;
            foreach (var field in oldFields)
            {
                var retained = currentTypes.TryGetValue(field.Id, out var updated);
                if (retained && updated!.Type != "duration") continue;
                if (!values.TryGetValue(field.Id, out var value)) continue;
                if (!Blank(value) && !(field.Type == "boolean" && value.ValueKind == System.Text.Json.JsonValueKind.False))
                    throw new WorkspaceException($"Поле «{field.Name}» містить дані. Очистьте їх перед вилученням поля.", 409);
                values.Remove(field.Id);
            }
            var normalized = ValidateValues(definition, values, records);
            var json = WorkspaceJson.Write(normalized);
            if (recordRow.Values == json) continue;
            recordRow.Values = json;
            recordRow.Version++;
        }

        if (row is null)
        {
            row = new EntityRow { Id = id };
            db.Entities.Add(row);
        }
        else row.Version++;
        row.Definition = WorkspaceJson.Write(definition);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return Results.Ok(new { entity = row.ToDto(), records = recordRows.Where(x => x.EntityId == id).Select(x => x.ToDto()) });
    }

    private static async Task<IResult> SaveRecord(string entityId, string id, RecordInput input, WorkspaceDb db, bool create)
    {
        await using var transaction = await db.Database.BeginTransactionAsync();
        var entity = await db.Entities.FindAsync(entityId);
        if (entity is null) return Results.NotFound();
        var row = create ? null : await db.Records.FindAsync(id);
        if (!create && row?.EntityId != entityId) return Results.NotFound();
        if (row is not null) CheckVersion(row.Version, input.Version);
        var records = (await db.Records.AsNoTracking().ToListAsync()).ToDictionary(x => x.Id, x => x.ToDto());
        var values = ValidateValues(entity.ToDto().Definition,
            input.Values ?? throw new WorkspaceException("Вкажіть значення полів."), records);
        Require(values.Values.Any(value => value.ValueKind != System.Text.Json.JsonValueKind.False),
            "Не можна зберегти порожній запис. Заповніть хоча б одне поле.");
        if (row?.ToDto().Values is { } stored && Transferred(entityId, stored) && Transferred(entityId, values) && !input.Unlock)
            Require(!ChangedFields(stored, values).Any(),
                "Запис передано в ITA, тому змінити його не можна. Спершу зніміть у ньому «Передано в ITA».", 409);

        if (row is null)
        {
            row = new RecordRow { Id = id, EntityId = entityId, CreatedAt = DateTime.UtcNow };
            db.Records.Add(row);
        }
        else row.Version++;
        row.Values = WorkspaceJson.Write(values);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return Results.Ok(row.ToDto());
    }

    private static async Task<IResult> RecordHistory(string entityId, string id, WorkspaceDb db)
    {
        if (!await db.Records.AnyAsync(x => x.Id == id && x.EntityId == entityId)) return Results.NotFound();
        var rows = await db.RecordHistory.AsNoTracking().Where(x => x.RecordId == id).OrderByDescending(x => x.Id).ToListAsync();
        return Results.Ok(rows.Select(x => new { x.Id, ChangedAt = DateTime.SpecifyKind(x.ChangedAt, DateTimeKind.Utc), x.Source,
            Changes = WorkspaceJson.Read<FieldChange[]>(x.Changes) }));
    }

    private static async Task<IResult> RecordReferences(string entityId, string id, WorkspaceDb db)
    {
        var row = await db.Records.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id);
        if (row?.EntityId != entityId) return Results.NotFound();
        var definitions = (await db.Entities.AsNoTracking().ToListAsync()).ToDictionary(x => x.Id, x => x.ToDto().Definition);
        var index = ReferenceIndex((await db.Records.AsNoTracking().ToListAsync()).Select(x => x.ToDto()), definitions);
        object Groups(IEnumerable<RecordDto> records) => records.GroupBy(x => x.EntityId)
            .Select(x => new { entityId = x.Key, name = definitions[x.Key].Name, count = x.Count() }).ToArray();
        return Results.Ok(new { direct = Groups(index[id]), cascade = Groups(CascadeSet(id, index).Values), limit = MaxCascade });
    }

    private static async Task<IResult> DeleteRecord(string entityId, string id, int version, string? mode,
        string? replacementId, int? expected, WorkspaceDb db)
    {
        await using var transaction = await db.Database.BeginTransactionAsync();
        var row = await db.Records.FindAsync(id);
        if (row?.EntityId != entityId) return Results.NotFound();
        CheckVersion(row.Version, version);
        Require(mode is null or "cascade" or "replace", "Невідомий режим видалення.");
        Require(!Transferred(entityId, row.ToDto().Values),
            "Запис передано в ITA, тому видалити його не можна. Спершу зніміть у ньому «Передано в ITA» і збережіть.", 409);

        var definitions = (await db.Entities.AsNoTracking().ToListAsync()).ToDictionary(x => x.Id, x => x.ToDto().Definition);
        var rows = await db.Records.ToDictionaryAsync(x => x.Id);
        var records = rows.Values.Select(x => x.ToDto()).ToDictionary(x => x.Id);
        var index = ReferenceIndex(records.Values, definitions);
        var direct = index[id].ToList();
        if (direct.Count > 0 && mode is null)
            throw new WorkspaceException($"Видалення заблоковано: на запис посилається сутність «{definitions[direct[0].EntityId].Name}».", 409);

        var removed = new List<string> { id };
        var updated = new List<RecordRow>();
        if (mode == "cascade")
        {
            var cascade = CascadeSet(id, index);
            Require(expected is null || expected == cascade.Count, "Пов’язані записи вже змінено. Закрийте вікно й повторіть дію.", 409);
            Require(cascade.Count <= MaxCascade,
                $"Каскадне видалення зупинено: пов’язаних записів {cascade.Count}, дозволено не більше {MaxCascade}.", 409);
            removed.AddRange(cascade.Keys);
        }
        else if (mode == "replace")
        {
            Require(expected is null || expected == direct.Count, "Пов’язані записи вже змінено. Закрийте вікно й повторіть дію.", 409);
            Require(!string.IsNullOrEmpty(replacementId) && replacementId != id, "Виберіть інший запис для заміни.");
            Require(records.TryGetValue(replacementId!, out var replacement) && replacement.EntityId == entityId,
                "Запис для заміни має належати тій самій сутності.");
        }

        var locked = removed.Select(x => records[x]).Concat(mode == "replace" ? direct : []).Count(x => Transferred(x.EntityId, x.Values));
        Require(locked == 0, $"Видалення заблоковано: серед пов’язаних записів уже передано в ITA — {locked}. Спершу зніміть у них «Передано в ITA».", 409);

        foreach (var removedId in removed) records.Remove(removedId);
        foreach (var record in mode == "replace" ? direct : [])
        {
            var definition = definitions[record.EntityId];
            var values = record.Values.ToDictionary(x => x.Key, x => x.Value);
            foreach (var field in definition.Fields.Where(IsRelation).Where(x => values.ContainsKey(x.Id)))
                values[field.Id] = values[field.Id].ValueKind == JsonValueKind.Array
                    ? WorkspaceJson.Element(RelationIds(values[field.Id]).Select(x => x == id ? replacementId! : x).Distinct().ToArray())
                    : values[field.Id].GetString() == id ? WorkspaceJson.Element(replacementId!) : values[field.Id];
            var target = rows[record.Id];
            target.Values = WorkspaceJson.Write(ValidateValues(definition, values, records));
            target.Version++;
            updated.Add(target);
        }
        foreach (var (key, definition) in definitions)
        {
            try { ValidateDefinition(key, definition, definitions, records); }
            catch (WorkspaceException)
            {
                throw new WorkspaceException($"Видалення заблоковано: запис використовується в поданні або кнопці сутності «{definition.Name}».", 409);
            }
        }

        db.Records.RemoveRange(removed.Select(x => rows[x]));
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return mode is null ? Results.NoContent() : Results.Ok(new { deleted = removed, updated = updated.Select(x => x.ToDto()) });
    }

    private static void CheckVersion(int current, int? expected) =>
        Require(current == expected, "Дані вже змінено. Оновіть сторінку й повторіть дію.", 409);
}
