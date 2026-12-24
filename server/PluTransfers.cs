using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;

namespace ItaWorkHours;

internal static class PluTransferState
{
    public const string Created = "created", Unverified = "unverified", Unknown = "unknown", Refused = "refused", NotSent = "notSent";
}

internal sealed record PluPlanRow(string RecordId, int Version, PluDraft? Draft, string? Order, string? Period, string? Reason, string? Kind);
/// <summary>Чому запис не переноситься: він уже є, перетинається з іншим або має помилку.</summary>
internal sealed record PluRefusal(string Kind, string Text)
{
    public static PluRefusal Exists(string text) => new("exists", text);
    public static PluRefusal Overlap(string text) => new("overlap", text);
    public static implicit operator PluRefusal(string text) => new("problem", text);
}
internal sealed record PluPlan(string UserName, PluPlanRow[] Rows);
internal sealed record PluTransferResult(string RecordId, string State, PluDraft? Draft, long? PluId, string? Message);
internal sealed record PluPlanInput(string[]? RecordIds, string? Place, string? TimeZone);
internal sealed record PluSendInput(string? RecordId, int Version, PluDraft? Draft, string? UserName, string? TimeZone);

/// <summary>Спільне для всіх запитів: одне надсилання за раз і відповіді ITA, які не треба питати вдруге.</summary>
internal sealed class PluTransferGate
{
    public SemaphoreSlim Sending { get; } = new(1, 1);
    public ConcurrentDictionary<int, (ItaTask Task, DateTime At)> Tasks { get; } = new();
    public ConcurrentDictionary<int, (PluPeriod? Period, DateTime At)> Periods { get; } = new();
    public ConcurrentDictionary<int, (string? Order, DateTime At)> Orders { get; } = new();
    public ConcurrentDictionary<string, bool> Accounts { get; } = new();

    public void Forget()
    {
        Tasks.Clear();
        Periods.Clear();
        Orders.Clear();
    }
}

/// <summary>
/// Переносить записи журналу в PLU і нічого про це не запам’ятовує: чи передано запис, вирішують позначка «Передано в ITA»
/// та рядки, які зараз є в PLU. ADD не має ключа ідемпотентності, тому кожен запис надсилається рівно один раз.
/// </summary>
internal sealed partial class PluTransfers(WorkspaceDb db, PluClient plu, ItaClient ita, PluTransferGate gate)
{
    public const int MaxText = 254;
    public const int MaxRecords = 200;
    // Лише коди з підтвердженою назвою, придатні для звичайної роботи.
    private static readonly string[] Places = ["Д", "К", "Г", "Я"];

    public async Task<PluPlan> Plan(string[]? recordIds, string? place, string? timeZone, CancellationToken cancellationToken)
    {
        if (recordIds is not { Length: > 0 and <= MaxRecords } || recordIds.Distinct().Count() != recordIds.Length)
            throw new WorkspaceException($"Виберіть від 1 до {MaxRecords} записів.");
        // Задачу могли щойно виправити в ITA, тож кожен перегляд читає її заново.
        gate.Forget();
        return await Prepare(recordIds, place, timeZone, cancellationToken);
    }

    public async Task<PluTransferResult> Send(PluSendInput input, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(input.RecordId) || input.Draft is not { } draft) throw new WorkspaceException("Спершу перегляньте запис.");
        if (!await gate.Sending.WaitAsync(0, cancellationToken))
            throw new WorkspaceException("Інше перенесення ще триває. Дочекайтеся його результату.", 409);
        try
        {
            PluTransferResult NotSent(string reason) => new(input.RecordId, PluTransferState.NotSent, draft, null, reason);
            PluPlan plan;
            try { plan = await Prepare([input.RecordId], draft.Place, input.TimeZone, cancellationToken); }
            catch (WorkspaceException error) { return NotSent(error.Message); }
            var row = plan.Rows[0];
            if (row.Reason is { } reason) return NotSent(reason);
            if (plan.UserName != (input.UserName ?? "")) return NotSent("Обліковий запис ITA змінився після перегляду.");
            var version = await db.Records.AsNoTracking().Where(record => record.Id == input.RecordId)
                .Select(record => (int?)record.Version).SingleOrDefaultAsync(cancellationToken);
            if (version != input.Version || row.Version != input.Version || row.Draft != draft)
                return NotSent("Дані змінилися після перегляду. Перегляньте запис ще раз.");

            // Від цього місця закриття вікна нічого не скасовує: створений рядок має отримати позначку.
            var added = await plu.Add(draft);
            if (added.State != PluTransferState.Created) return new(input.RecordId, added.State, draft, null, added.Message);
            var marked = await Mark(input.RecordId, input.Version);
            var difference = await Verify(draft, added.Id!.Value);
            var message = string.Join(" ", new[] { difference, marked ? null : "Позначку «Передано в ITA» поставити не вдалося, поставте її самі." }.OfType<string>());
            return new(input.RecordId, difference is null ? PluTransferState.Created : PluTransferState.Unverified, draft, added.Id,
                message.Length == 0 ? null : message);
        }
        finally { gate.Sending.Release(); }
    }

    private async Task<PluPlan> Prepare(string[] recordIds, string? place, string? timeZone, CancellationToken cancellationToken)
    {
        if (!Places.Contains(place)) throw new WorkspaceException("Виберіть місце виконання зі списку.");
        if (timeZone is not null && !WorkspaceRules.IsTimeZone(timeZone)) throw new WorkspaceException("Не вдалося визначити часовий пояс журналу.");
        // Клієнт не передає пояс, лише коли журнал ведеться за київським часом.
        var source = timeZone is null ? Local.Kyiv : TimeZoneInfo.FindSystemTimeZoneById(timeZone);
        var rows = await db.Records.AsNoTracking().Where(row => row.EntityId == "journal" || row.EntityId == "tasks").ToListAsync(cancellationToken);
        var journal = rows.Where(row => row.EntityId == "journal").Select(row => new Local(row.ToDto(), source)).ToDictionary(row => row.Record.Id);
        var tasks = rows.Where(row => row.EntityId == "tasks").Select(row => row.ToDto()).ToDictionary(row => row.Id);
        var selected = recordIds.Select(id => journal.GetValueOrDefault(id) ?? throw new WorkspaceException("Запис журналу не знайдено. Оновіть вікно.", 404)).ToArray();

        var reasons = new Dictionary<string, PluRefusal>();
        var drafts = new Dictionary<string, PluDraft>();
        var orders = new Dictionary<string, string?>();
        var periods = new Dictionary<string, string?>();
        foreach (var row in selected)
        {
            var task = tasks.GetValueOrDefault(row.Text("task"));
            if (LocalReason(row, task, journal.Values) is { } reason) { reasons[row.Record.Id] = reason; continue; }
            var code = int.Parse(Value(task!, "code"), NumberStyles.None, CultureInfo.InvariantCulture);
            try
            {
                var found = await Find(code, cancellationToken);
                var period = await Period(code, cancellationToken);
                periods[row.Record.Id] = Shown(period);
                var text = Compose(row.Text("text"), Prefix(task!, found, row.Text("text")));
                var length = text.ReplaceLineEndings("\r\n").Length;
                if (length > MaxText) reasons[row.Record.Id] = $"Опис разом із префіксом має {length} символів, у PLU вміщується {MaxText}.";
                else if (TaskReason(found, period, row.Date) is { } refused) reasons[row.Record.Id] = refused;
                else drafts[row.Record.Id] = new(row.Date, row.From, row.To, code, text, place!);
            }
            catch (WorkspaceException error) { reasons[row.Record.Id] = "Не вдалося перевірити задачу в ITA. " + error.Message; }
        }
        foreach (var (id, draft) in drafts)
        {
            try
            {
                orders[id] = await Order(draft.Code, cancellationToken);
                if (OrderReason(orders[id]) is { } reason) reasons[id] = reason;
            }
            catch (WorkspaceException error) { reasons[id] = "Не вдалося перевірити замовлення задачі. " + error.Message; }
        }

        var userName = "";
        if (drafts.Count > 0)
        {
            var from = drafts.Values.Min(draft => draft.Date)!;
            var to = drafts.Values.Max(draft => draft.Date)!;
            var (first, last) = (Date(from), Date(to));
            if (last.DayNumber - first.DayNumber >= PluClient.MaxDays) throw new WorkspaceException($"Виберіть записи в межах {PluClient.MaxDays} днів.");
            (var entries, var skipped, userName) = await plu.Entries(first, last, cancellationToken);
            if (skipped > 0) throw new WorkspaceException($"ITA повернула рядки PLU, які не вдалося прочитати: {skipped}. Перевірити перетини неможливо.", 502);
            if (entries.Length > 0) gate.Accounts[userName] = true;
            else if (!gate.Accounts.ContainsKey(userName))
            {
                // Без прив’язаного виконавця ITA повертає порожній журнал, а час може записати на виконавця задачі.
                var (history, _, _) = await plu.Entries(last.AddDays(1 - PluClient.MaxDays), last, cancellationToken);
                if (history.Length == 0)
                    throw new WorkspaceException($"У PLU немає жодного вашого рядка за {PluClient.MaxDays} днів. Внесіть перший запис в ITA вручну: інакше час може записатися на іншого виконавця.", 409);
                gate.Accounts[userName] = true;
            }
            foreach (var (id, draft) in drafts)
                if (PluReason(draft, entries, IsOwnTime) is { } reason) reasons.TryAdd(id, reason);
        }
        return new(userName, selected.Select(row => new PluPlanRow(row.Record.Id, row.Record.Version,
            drafts.GetValueOrDefault(row.Record.Id), orders.GetValueOrDefault(row.Record.Id), periods.GetValueOrDefault(row.Record.Id),
            reasons.GetValueOrDefault(row.Record.Id)?.Text, reasons.GetValueOrDefault(row.Record.Id)?.Kind)).ToArray());

        // Рядок PLU, внесений за місцевим часом: години ті самі, що в журналі, хоча мали б бути переведені.
        bool IsOwnTime(PluEntry entry)
        {
            var same = journal.Values.Where(row => tasks.GetValueOrDefault(row.Text("task")) is { } task &&
                Value(task, "code") == entry.Code.ToString(CultureInfo.InvariantCulture)).ToArray();
            return same.Any(row => row.Shifted && row.Own == (entry.Date, entry.From, entry.To)) &&
                !same.Any(row => row.Start is not null && row.End is not null && (row.Date, row.From, row.To) == (entry.Date, entry.From, entry.To));
        }
    }

    private static PluRefusal? LocalReason(Local row, RecordDto? task, IEnumerable<Local> journal)
    {
        if (row.Flag("transferred")) return PluRefusal.Exists("Уже позначено «Передано в ITA». Якщо рядок видалено в ITA, зніміть цю позначку в записі.");
        if (row.Flag("entryFromA")) return "Запис з «А»: така передача поки не реалізована.";
        if (task is null) return "Не вибрано задачу.";
        if (!int.TryParse(Value(task, "code"), NumberStyles.None, CultureInfo.InvariantCulture, out var code) || code <= 0) return "У задачі немає числового коду ITA.";
        if (row.Start is null || row.End is null) return "Не вказано початок або кінець.";
        if (row.End <= row.Start) return "Кінець має бути пізніше за початок.";
        if (row.Start.Value.Date != row.End.Value.Date) return "За київським часом запис переходить через північ: розділіть його за днями.";
        if (string.IsNullOrWhiteSpace(row.Text("text"))) return "Опис порожній.";
        var other = journal.FirstOrDefault(item => item != row && item.Start < row.End && row.Start < item.End);
        return other is null ? null : PluRefusal.Overlap($"Перетин із записом журналу {other.From}–{other.To}.");
    }

    private static PluRefusal? PluReason(PluDraft draft, PluEntry[] entries, Func<PluEntry, bool> isOwnTime)
    {
        var day = entries.Where(entry => entry.Date == draft.Date).ToArray();
        bool SameWork(PluEntry entry) => entry.Code == draft.Code && Bare(entry.Text) == Bare(draft.Text);
        string Note(PluEntry entry) => isOwnTime(entry) ? " Схоже, той рядок внесено за місцевим часом, а не за київським." : "";
        if (day.FirstOrDefault(entry => SameWork(entry) && entry.From == draft.From && entry.To == draft.To) is { } same)
            return PluRefusal.Exists($"Такий рядок уже є в PLU: №{same.Id}.");
        if (day.FirstOrDefault(entry => string.CompareOrdinal(entry.From, draft.To) < 0 && string.CompareOrdinal(draft.From, entry.To) < 0) is { } other)
            return PluRefusal.Overlap($"Перетин із PLU {other.From}–{other.To}, задача {other.Code}.{Note(other)}");
        return day.FirstOrDefault(SameWork) is { } moved
            ? PluRefusal.Overlap($"Такий самий опис уже є в PLU з іншим часом: {moved.From}–{moved.To}.{Note(moved)}") : null;
    }

    // Замовлення передати не можна: ITA бере його із задачі, а якщо воно не підходить, ставить 8-МЗ без відмови.
    private async Task<string?> Order(int code, CancellationToken cancellationToken)
    {
        if (gate.Orders.TryGetValue(code, out var known) && DateTime.UtcNow - known.At < TimeSpan.FromMinutes(2)) return known.Order;
        var value = code.ToString(CultureInfo.InvariantCulture);
        var order = (await plu.Tasks(value, cancellationToken)).FirstOrDefault(task => task.Code == value)?.OrderCode;
        gate.Orders[code] = (order, DateTime.UtcNow);
        return order;
    }

    private static string? OrderReason(string? order) => order switch
    {
        null => "ITA не знайшла задачу з таким кодом.",
        "" => "У задачі немає замовлення: ITA поставила б 8-МЗ.",
        _ when order.StartsWith("8-МЗ", StringComparison.OrdinalIgnoreCase) => "У задачі стоїть замовлення 8-МЗ.",
        _ => null
    };

    private async Task<ItaTask> Find(int code, CancellationToken cancellationToken)
    {
        if (gate.Tasks.TryGetValue(code, out var known) && DateTime.UtcNow - known.At < TimeSpan.FromMinutes(2)) return known.Task;
        var found = await ita.Find(code, cancellationToken) ?? throw new WorkspaceException("Задачу не знайдено або доступ відсутній.", 404);
        gate.Tasks[code] = (found, DateTime.UtcNow);
        return found;
    }

    private async Task<PluPeriod?> Period(int code, CancellationToken cancellationToken)
    {
        if (gate.Periods.TryGetValue(code, out var known) && DateTime.UtcNow - known.At < TimeSpan.FromMinutes(2)) return known.Period;
        PluPeriod? period;
        // Не всі задачі доступні цьому розрахунку. Тоді перегляд каже, що строки не перевірено.
        try { period = await plu.Period(code, cancellationToken); }
        catch (WorkspaceException) { return null; }
        gate.Periods[code] = (period, DateTime.UtcNow);
        return period;
    }

    /// <summary>
    /// Перевірки, які ITA робить сама, але через API замість відмови мовчки ставить 8-МЗ.
    /// Прив’язку до проєкту, ліміти часу й бюджет звідси не видно.
    /// </summary>
    private static string? TaskReason(ItaTask task, PluPeriod? period, string date)
    {
        if (task.Status == "X") return "Задачу виключено під час перепланування: ITA не прийме за нею час.";
        if (task is { Status: "C", TaskType: 2 or 4 or 5 or 6 }) return "Звернення закрито замовником: ITA не прийме за ним час.";
        // Строки діють, лише коли заповнені обидва, межі включно.
        return period is { From: { } from, To: { } to } && (Date(date) < from || Date(date) > to)
            ? $"Задачу заплановано на {from:dd.MM.yyyy}–{to:dd.MM.yyyy}: запис за {Date(date):dd.MM.yyyy} ITA не прийме. Потрібно змінити строки задачі в ITA." : null;
    }

    private static string? Shown(PluPeriod? period) => period switch
    {
        null => null,
        { From: { } from, To: { } to } => $"{from:dd.MM.yyyy}–{to:dd.MM.yyyy}",
        _ => "без обмежень"
    };

    private static string Prefix(RecordDto task, ItaTask found, string text)
    {
        if (AppealLink().IsMatch(text)) return "";
        if (AppealPrefix().Match(Value(task, "pluPrefix")) is { Success: true } stored) return stored.Value.TrimStart();
        return AppealPrefix().Match(found.WorkLogName) is { Success: true } match ? match.Value.TrimStart() : found.OwnPluPrefix;
    }

    // Те саме правило, що й pluText в інтерфейсі.
    private static string Compose(string text, string prefix) =>
        prefix.Length == 0 ? text.ReplaceLineEndings("\n") : prefix + text.TrimStart().ReplaceLineEndings("\n");

    private static string Bare(string text) => Normalize(AppealLink().Replace(text, "", 1));
    // ITA обрізає пробіли й переноси наприкінці опису.
    private static string Normalize(string text) => text.ReplaceLineEndings("\n").Trim();

    // Повертає, що не так зі створеним рядком, або null, якщо він такий, як надсилали.
    private async Task<string?> Verify(PluDraft draft, long id)
    {
        try
        {
            var day = Date(draft.Date);
            var (entries, _, _) = await plu.Entries(day, day, CancellationToken.None);
            if (entries.FirstOrDefault(item => item.Id == id) is not { } entry)
                return "Рядок створено, але у вашому журналі PLU його не видно. Перевірте в ITA, на кого записано час.";
            var differences = new[]
            {
                entry.From == draft.From && entry.To == draft.To ? null : "час", entry.Code == draft.Code ? null : "задача",
                Normalize(entry.Text) == Normalize(draft.Text) ? null : "опис", entry.Place == draft.Place ? null : "місце"
            }.OfType<string>().ToArray();
            return differences.Length == 0 ? null : "Рядок створено, але в PLU відрізняється: " + string.Join(", ", differences) + ".";
        }
        catch (WorkspaceException error) { return "Рядок створено, але звірити його не вдалося. " + error.Message; }
    }

    private async Task<bool> Mark(string recordId, int version)
    {
        var definition = (await db.Entities.AsNoTracking().SingleAsync(entity => entity.Id == "journal")).ToDto().Definition;
        if (await db.Records.FindAsync(recordId) is not { } record || record.Version != version ||
            !definition.Fields.Any(field => field is { Id: "transferred", Type: "boolean" })) return false;
        var values = record.ToDto().Values;
        values["transferred"] = WorkspaceJson.Element(true);
        record.Values = WorkspaceJson.Write(values);
        record.Version++;
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException) { return false; }
        WorkspaceChanges.Notify(db);
        return true;
    }

    private static DateOnly Date(string value) => DateOnly.ParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static string Value(RecordDto record, string field) => record.Values.GetValueOrDefault(field) switch
    {
        { ValueKind: JsonValueKind.String } value => value.GetString()!.Trim(),
        { ValueKind: JsonValueKind.Number } value => value.GetRawText(),
        _ => ""
    };

    /// <summary>Запис журналу з часом, переведеним у київський: PLU іншого не знає.</summary>
    private sealed class Local(RecordDto record, TimeZoneInfo source)
    {
        public static readonly TimeZoneInfo Kyiv = TimeZoneInfo.FindSystemTimeZoneById("Europe/Kyiv");

        public RecordDto Record { get; } = record;
        public DateTime? Start { get; } = Moment(record, "start", source);
        public DateTime? End { get; } = Moment(record, "end", source);
        public bool Shifted => Start is not null && End is not null && (Date, From, To) != Own;
        /// <summary>Дата й години так, як їх записано в журналі.</summary>
        public (string Date, string From, string To) Own => (Part("start", 0, 10), Part("start", 11, 5), Part("end", 11, 5));
        public string Date => Start!.Value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        public string From => Start!.Value.ToString("HH:mm", CultureInfo.InvariantCulture);
        public string To => End!.Value.ToString("HH:mm", CultureInfo.InvariantCulture);
        public string Text(string field) => Record.Values.GetValueOrDefault(field) is { ValueKind: JsonValueKind.String } value ? value.GetString()! : "";
        public bool Flag(string field) => Record.Values.GetValueOrDefault(field).ValueKind == JsonValueKind.True;

        private string Part(string field, int start, int length) => Value(Record, field) is { Length: 16 } value ? value.Substring(start, length) : "";
        private static DateTime? Moment(RecordDto record, string field, TimeZoneInfo source) => DateTime.TryParseExact(Value(record, field), "yyyy-MM-dd'T'HH:mm",
            CultureInfo.InvariantCulture, DateTimeStyles.None, out var moment) && !source.IsInvalidTime(moment)
            ? TimeZoneInfo.ConvertTime(moment, source, Kyiv) : null;
    }

    private const string Appeal = @"\A\s*(?:(?:Відповідь на Online-звернення|Ответ на Online-обращение|Answer to Online-appeal)\s+)?" +
        @"https?://support\.it-enterprise\.com/(?:Inner)?TaskDetails\.aspx\?TaskCode=[0-9]+\s*";
    [GeneratedRegex(Appeal + ";", RegexOptions.IgnoreCase)] private static partial Regex AppealPrefix();
    [GeneratedRegex(Appeal + @"[:;,–—-]?\s*(?:З:[^:\n]*:\s*)?", RegexOptions.IgnoreCase)] private static partial Regex AppealLink();
}
