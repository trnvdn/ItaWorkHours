using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;

namespace ItaWorkHours;

public sealed class PluTransferRow
{
    public const string Sending = "sending", Created = "created", Unverified = "unverified", Unknown = "unknown",
        Refused = "refused", NotSent = "notSent", Skipped = "skipped", Dismissed = "dismissed";
    /// <summary>Стани, за яких рядок у PLU є або може бути: повторне надсилання заборонене.</summary>
    public const string ActiveFilter = "\"State\" IN ('sending', 'created', 'unverified', 'unknown')";

    public string Id { get; set; } = "";
    public string BatchId { get; set; } = "";
    public string RecordId { get; set; } = "";
    public string Account { get; set; } = "";
    public string State { get; set; } = "";
    public string? Draft { get; set; }
    /// <summary>Рядки PLU за цей день, які були до надсилання.</summary>
    public string? KnownIds { get; set; }
    public long? PluId { get; set; }
    public string? Message { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? CheckedAt { get; set; }

    public bool Active => State is Sending or Created or Unverified or Unknown;
}

internal sealed record PluPlanRow(string RecordId, int Version, PluDraft? Draft, string? Order, string? Period, string? Reason);
internal sealed record PluPlan(string UserName, PluPlanRow[] Rows);
internal sealed record PluTransferDto(string Id, string BatchId, string RecordId, string State, PluDraft? Draft, long? PluId,
    string? Message, DateTime CreatedAt, DateTime? CheckedAt);
internal sealed record PluPlanInput(string[]? RecordIds, string? Place);
internal sealed record PluSendInput(string? BatchId, string? RecordId, int Version, PluDraft? Draft, string? UserName);
internal sealed record PluSkippedInput(string? BatchId, PluSkippedRow[]? Rows, bool Stopped = false);
internal sealed record PluSkippedRow(string? RecordId, string? Reason);
internal sealed record PluResolveInput(long? PluId);

/// <summary>Спільне для всіх запитів: одне надсилання за раз і відповіді ITA, які не треба питати вдруге.</summary>
internal sealed class PluTransferGate
{
    public SemaphoreSlim Sending { get; } = new(1, 1);
    public ConcurrentDictionary<int, (ItaTask Task, DateTime At)> Tasks { get; } = new();
    public ConcurrentDictionary<int, (PluPeriod? Period, DateTime At)> Periods { get; } = new();
    public ConcurrentDictionary<int, (string? Order, DateTime At)> Orders { get; } = new();
    public ConcurrentDictionary<string, bool> Accounts { get; } = new();
}

/// <summary>
/// Переносить записи журналу в PLU. ADD не має ключа ідемпотентності, тому кожна спроба записується в базу до надсилання,
/// надсилається рівно один раз, а незрозумілий результат забороняє повтор, доки його не розв’яже користувач.
/// </summary>
internal sealed partial class PluTransfers(WorkspaceDb db, PluClient plu, ItaClient ita, PluTransferGate gate)
{
    public const int MaxText = 254;
    public const int MaxRecords = 200;
    // Лише коди з підтвердженою назвою, придатні для звичайної роботи.
    private static readonly string[] Places = ["Д", "К", "Г", "Я"];

    public async Task<PluPlan> Plan(string[]? recordIds, string? place, CancellationToken cancellationToken)
    {
        if (recordIds is not { Length: > 0 and <= MaxRecords } || recordIds.Distinct().Count() != recordIds.Length)
            throw new WorkspaceException($"Виберіть від 1 до {MaxRecords} записів.");
        var (plan, _) = await Prepare(recordIds, place, cancellationToken);
        return plan;
    }

    public async Task<PluTransferDto> Send(PluSendInput input, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(input.BatchId) || input.BatchId.Length > 64 || string.IsNullOrWhiteSpace(input.RecordId) || input.Draft is null)
            throw new WorkspaceException("Спершу перегляньте запис.");
        if (!await gate.Sending.WaitAsync(0, cancellationToken))
            throw new WorkspaceException("Інше перенесення ще триває. Дочекайтеся його результату.", 409);
        try
        {
            await Recover();
            PluPlanRow row;
            PluEntry[] day;
            string userName;
            try
            {
                (var plan, day) = await Prepare([input.RecordId], input.Draft.Place, cancellationToken);
                (row, userName) = (plan.Rows[0], plan.UserName);
            }
            catch (WorkspaceException error) { return await Add(input.BatchId, input.RecordId, "", input.Draft, PluTransferRow.NotSent, error.Message); }

            var reason = row.Reason ?? (userName != (input.UserName ?? "") ? "Обліковий запис ITA змінився після перегляду."
                : row.Version != input.Version || row.Draft != input.Draft ? "Дані змінилися після перегляду. Перегляньте запис ще раз." : null);
            if (reason is not null) return await Add(input.BatchId, input.RecordId, userName, input.Draft, PluTransferRow.NotSent, reason);

            var attempt = New(input.BatchId, input.RecordId, userName, input.Draft, PluTransferRow.Sending, null);
            attempt.KnownIds = WorkspaceJson.Write(day.Select(entry => entry.Id).ToArray());
            await using (var transaction = await db.Database.BeginTransactionAsync(cancellationToken))
            {
                var version = await db.Records.AsNoTracking().Where(record => record.Id == input.RecordId)
                    .Select(record => (int?)record.Version).SingleOrDefaultAsync(cancellationToken);
                if (version != input.Version)
                    throw new WorkspaceException("Запис змінився. Перегляньте його ще раз.", 409);
                db.PluTransfers.Add(attempt);
                try { await db.SaveChangesAsync(cancellationToken); }
                catch (DbUpdateException) { throw new WorkspaceException("Цей запис уже переносить інше вікно.", 409); }
                await transaction.CommitAsync(cancellationToken);
            }

            // Від цього місця закриття вікна нічого не скасовує: результат надсилання має потрапити в базу.
            var added = await plu.Add(input.Draft);
            if (added.State == PluTransferRow.Created && await db.PluTransfers.AnyAsync(other => other.PluId == added.Id))
                added = new(PluTransferRow.Unknown, null, $"ITA повернула номер {added.Id}, який уже належить іншому запису.");
            if (added.State != PluTransferRow.Created)
            {
                (attempt.State, attempt.Message) = (added.State, added.Message);
                await Save();
                return ToDto(attempt);
            }
            await Link(attempt, added.Id!.Value, input.Version, PluTransferRow.Unverified, "Рядок створено, звірка з PLU не завершена.");
            await Verify(attempt);
            return ToDto(attempt);
        }
        finally { gate.Sending.Release(); }
    }

    /// <summary>Зберігає в протоколі записи, які не пройшли фільтр у перегляді або до яких не дійшла черга.</summary>
    public async Task<PluTransferDto[]> Skip(PluSkippedInput input)
    {
        if (string.IsNullOrWhiteSpace(input.BatchId) || input.BatchId.Length > 64 || input.Rows is not { Length: <= MaxRecords } ||
            input.Rows.Any(row => row is null || string.IsNullOrWhiteSpace(row.RecordId) || string.IsNullOrWhiteSpace(row.Reason) || row.Reason.Length > 1000))
            throw new WorkspaceException("Неправильний перелік пропущених записів.");
        var rows = input.Rows.Select(row => New(input.BatchId, row.RecordId!, "", null,
            input.Stopped ? PluTransferRow.NotSent : PluTransferRow.Skipped, row.Reason)).ToArray();
        db.PluTransfers.AddRange(rows);
        await Save();
        return rows.Select(ToDto).ToArray();
    }

    public async Task<PluTransferDto[]> List()
    {
        if (await gate.Sending.WaitAsync(0))
        {
            try { await Recover(); }
            finally { gate.Sending.Release(); }
        }
        // Прив’язки потрібні всі, решта протоколу — лише свіжа.
        var active = await db.PluTransfers.AsNoTracking().Where(row => row.PluId != null || row.State == PluTransferRow.Unknown || row.State == PluTransferRow.Sending).ToListAsync();
        var recent = await db.PluTransfers.AsNoTracking().OrderByDescending(row => row.CreatedAt).Take(500).ToListAsync();
        return active.Concat(recent).DistinctBy(row => row.Id).OrderByDescending(row => row.CreatedAt).Select(ToDto).ToArray();
    }

    /// <summary>Перечитує PLU. Для невідомого результату повертає можливі збіги, але сам нічого не прив’язує.</summary>
    public Task<object> Refresh(string id) => Exclusive(id, async row =>
    {
        if (row.State == PluTransferRow.Unknown) return new { transfer = ToDto(row), candidates = await Candidates(row) };
        if (row.PluId is null) throw new WorkspaceException("Для цього запису нема чого звіряти.");
        await Verify(row);
        return (object)new { transfer = ToDto(row), candidates = Array.Empty<PluEntry>() };
    });

    public Task<PluTransferDto> Check(string id) => Exclusive(id, async row =>
    {
        if (row.State is not (PluTransferRow.Created or PluTransferRow.Unverified)) throw new WorkspaceException("Підтвердити можна лише створений рядок.");
        row.CheckedAt = DateTime.UtcNow;
        await Save();
        return ToDto(row);
    });

    /// <summary>Рішення користувача: прив’язати знайдений рядок або підтвердити, що в PLU його немає.</summary>
    public Task<PluTransferDto> Resolve(string id, long? pluId) => Exclusive(id, async row =>
    {
        if (pluId is { } linked)
        {
            if (row.State != PluTransferRow.Unknown) throw new WorkspaceException("Прив’язати можна лише запис із невідомим результатом.");
            if ((await Candidates(row)).All(entry => entry.Id != linked)) throw new WorkspaceException("Такого рядка в PLU вже немає. Перевірте ще раз.", 409);
            var version = await db.Records.AsNoTracking().Where(record => record.Id == row.RecordId).Select(record => record.Version).SingleOrDefaultAsync();
            await Link(row, linked, version, PluTransferRow.Created, "Прив’язано вручну після невідомого результату.");
            return ToDto(row);
        }
        if (row.State is PluTransferRow.Created or PluTransferRow.Unverified)
        {
            // Рядок могли перенести на інший день, тому дивимося ширше за день запису.
            var (entries, skipped) = await Around(row, PluClient.MaxDays / 2);
            if (skipped > 0) throw new WorkspaceException("ITA повернула рядки, які не вдалося прочитати. Перевірити, чи видалено рядок, неможливо.", 502);
            if (entries.FirstOrDefault(entry => entry.Id == row.PluId) is { } found)
                throw new WorkspaceException($"Рядок №{found.Id} досі є в PLU: {found.Date}, {found.From}–{found.To}. Спершу видаліть його в ITA.", 409);
        }
        else if (row.State != PluTransferRow.Unknown) throw new WorkspaceException("Цей запис уже можна перенести знову.");
        await using var transaction = await db.Database.BeginTransactionAsync();
        // Позначку ставив застосунок разом із прив’язкою, тож і знімає її разом із нею.
        if (row.PluId is not null) await Mark(row.RecordId, false, null);
        row.State = PluTransferRow.Dismissed;
        row.Message = row.PluId is null ? "Ви підтвердили, що рядка в ITA немає." : $"Рядок №{row.PluId} видалено з PLU, запис можна перенести знову.";
        // Видалений рядок більше не доводить, що ITA приймає час за цією задачею.
        (row.PluId, row.CheckedAt) = (null, null);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        WorkspaceChanges.Notify(db);
        return ToDto(row);
    });

    private async Task<T> Exclusive<T>(string id, Func<PluTransferRow, Task<T>> action)
    {
        if (!await gate.Sending.WaitAsync(TimeSpan.FromSeconds(5))) throw new WorkspaceException("Інше перенесення ще триває.", 409);
        try
        {
            await Recover();
            return await action(await db.PluTransfers.FindAsync(id) ?? throw new WorkspaceException("Перенесення не знайдено.", 404));
        }
        finally { gate.Sending.Release(); }
    }

    // Викликається лише коли нічого не надсилається: такий стан міг лишитися тільки після збою чи закриття застосунку.
    private async Task Recover()
    {
        var stale = await db.PluTransfers.Where(row => row.State == PluTransferRow.Sending).ToListAsync();
        if (stale.Count == 0) return;
        foreach (var row in stale)
            (row.State, row.Message) = (PluTransferRow.Unknown, "Перенесення перервано до отримання відповіді ITA.");
        await Save();
    }

    private async Task<(PluPlan Plan, PluEntry[] Entries)> Prepare(string[] recordIds, string? place, CancellationToken cancellationToken)
    {
        if (!Places.Contains(place)) throw new WorkspaceException("Виберіть місце виконання зі списку.");
        var rows = await db.Records.AsNoTracking().Where(row => row.EntityId == "journal" || row.EntityId == "tasks").ToListAsync(cancellationToken);
        var journal = rows.Where(row => row.EntityId == "journal").Select(row => new Local(row.ToDto())).ToDictionary(row => row.Record.Id);
        var tasks = rows.Where(row => row.EntityId == "tasks").Select(row => row.ToDto()).ToDictionary(row => row.Id);
        var transfers = (await db.PluTransfers.AsNoTracking().Where(row => recordIds.Contains(row.RecordId)).ToListAsync(cancellationToken))
            .Where(row => row.Active).ToDictionary(row => row.RecordId);
        var selected = recordIds.Select(id => journal.GetValueOrDefault(id) ?? throw new WorkspaceException("Запис журналу не знайдено. Оновіть вікно.", 404)).ToArray();

        var reasons = new Dictionary<string, string>();
        var drafts = new Dictionary<string, PluDraft>();
        var orders = new Dictionary<string, string?>();
        var periods = new Dictionary<string, string?>();
        foreach (var row in selected)
        {
            var task = tasks.GetValueOrDefault(row.Text("task"));
            if (LocalReason(row, task, transfers.GetValueOrDefault(row.Record.Id), journal.Values) is { } reason) { reasons[row.Record.Id] = reason; continue; }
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

        PluEntry[] entries = [];
        var userName = "";
        if (drafts.Count > 0)
        {
            var from = drafts.Values.Min(draft => draft.Date)!;
            var to = drafts.Values.Max(draft => draft.Date)!;
            var (first, last) = (Date(from), Date(to));
            if (last.DayNumber - first.DayNumber >= PluClient.MaxDays) throw new WorkspaceException($"Виберіть записи в межах {PluClient.MaxDays} днів.");
            (entries, var skipped, userName) = await plu.Entries(first, last, cancellationToken);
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
                if (PluReason(draft, entries) is { } reason) reasons.TryAdd(id, reason);
        }
        return (new(userName, selected.Select(row => new PluPlanRow(row.Record.Id, row.Record.Version,
            drafts.GetValueOrDefault(row.Record.Id), orders.GetValueOrDefault(row.Record.Id), periods.GetValueOrDefault(row.Record.Id),
            reasons.GetValueOrDefault(row.Record.Id))).ToArray()), entries);
    }

    private static string? LocalReason(Local row, RecordDto? task, PluTransferRow? transfer, IEnumerable<Local> journal)
    {
        if (transfer is not null)
            return transfer.PluId is { } id ? $"Уже перенесено, рядок PLU №{id}." : "Результат попередньої спроби невідомий. Спершу з’ясуйте його.";
        if (row.Flag("transferred")) return "Уже позначено «Передано в ITA».";
        if (row.Flag("entryFromA")) return "Запис з «А»: така передача поки не реалізована.";
        if (task is null) return "Не вибрано задачу.";
        if (!int.TryParse(Value(task, "code"), NumberStyles.None, CultureInfo.InvariantCulture, out var code) || code <= 0) return "У задачі немає числового коду ITA.";
        if (row.Start is null || row.End is null) return "Не вказано початок або кінець.";
        if (row.End <= row.Start) return "Кінець має бути пізніше за початок.";
        if (row.Start.Value.Date != row.End.Value.Date) return "Запис переходить через північ: розділіть його за днями.";
        if (string.IsNullOrWhiteSpace(row.Text("text"))) return "Опис порожній.";
        var other = journal.FirstOrDefault(item => item != row && item.Start < row.End && row.Start < item.End);
        return other is null ? null : $"Перетин із записом журналу {other.From}–{other.To}.";
    }

    private static string? PluReason(PluDraft draft, PluEntry[] entries)
    {
        foreach (var entry in entries.Where(entry => entry.Date == draft.Date))
        {
            var sameWork = entry.Code == draft.Code && Bare(entry.Text) == Bare(draft.Text);
            if (sameWork && entry.From == draft.From && entry.To == draft.To) return $"Такий рядок уже є в PLU: №{entry.Id}.";
            if (string.CompareOrdinal(entry.From, draft.To) < 0 && string.CompareOrdinal(draft.From, entry.To) < 0)
                return $"Перетин із PLU {entry.From}–{entry.To}, задача {entry.Code}.";
            if (sameWork) return $"Такий самий опис уже є в PLU з іншим часом: {entry.From}–{entry.To}.";
        }
        return null;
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

    private async Task Verify(PluTransferRow row)
    {
        try
        {
            var (entries, _) = await Day(row);
            var draft = WorkspaceJson.Read<PluDraft>(row.Draft!);
            var entry = entries.FirstOrDefault(item => item.Id == row.PluId);
            string[] differences = entry is null ? [] : new[]
            {
                entry.From == draft.From && entry.To == draft.To ? null : "час", entry.Code == draft.Code ? null : "задача",
                Normalize(entry.Text) == Normalize(draft.Text) ? null : "опис", entry.Place == draft.Place ? null : "місце"
            }.OfType<string>().ToArray();
            (row.State, row.Message) = entry is null
                ? (PluTransferRow.Unverified, "Рядок створено, але у вашому журналі PLU його не видно. Перевірте в ITA, на кого записано час.")
                : differences.Length > 0
                    ? (PluTransferRow.Unverified, "Рядок створено, але в PLU відрізняється: " + string.Join(", ", differences) + ".")
                    : (PluTransferRow.Created, (string?)null);
        }
        catch (WorkspaceException error)
        {
            (row.State, row.Message) = (PluTransferRow.Unverified, "Рядок створено, але звірити його не вдалося. " + error.Message);
        }
        await Save();
    }

    private async Task<PluEntry[]> Candidates(PluTransferRow row)
    {
        var draft = WorkspaceJson.Read<PluDraft>(row.Draft!);
        var known = WorkspaceJson.Read<long[]>(row.KnownIds!);
        var (entries, _) = await Day(row);
        var linked = await db.PluTransfers.Where(other => other.PluId != null).Select(other => other.PluId!.Value).ToListAsync();
        return entries.Where(entry => !known.Contains(entry.Id) && !linked.Contains(entry.Id) && entry.From == draft.From &&
            entry.To == draft.To && entry.Code == draft.Code && Normalize(entry.Text) == Normalize(draft.Text)).ToArray();
    }

    private Task<(PluEntry[] Entries, int Skipped)> Day(PluTransferRow row) => Around(row, 0);

    private async Task<(PluEntry[] Entries, int Skipped)> Around(PluTransferRow row, int days)
    {
        var day = Date(WorkspaceJson.Read<PluDraft>(row.Draft!).Date);
        var (entries, skipped, userName) = await plu.Entries(day.AddDays(-days), day.AddDays(days), CancellationToken.None);
        if (userName != row.Account) throw new WorkspaceException("Цей запис перенесено під іншим обліковим записом ITA.", 409);
        return (entries, skipped);
    }

    /// <summary>Номер рядка й позначка «Передано в ITA» зберігаються разом, щоб збій не лишив запис доступним для повтору.</summary>
    private async Task Link(PluTransferRow attempt, long pluId, int version, string state, string? message)
    {
        await using var transaction = await db.Database.BeginTransactionAsync();
        (attempt.PluId, attempt.State, attempt.Message) = (pluId, state, message);
        await Mark(attempt.RecordId, true, version);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        WorkspaceChanges.Notify(db);
    }

    private async Task Mark(string recordId, bool transferred, int? version)
    {
        var record = await db.Records.FindAsync(recordId);
        if (record is null) return;
        await db.Entry(record).ReloadAsync();
        var definition = (await db.Entities.AsNoTracking().SingleAsync(entity => entity.Id == "journal")).ToDto().Definition;
        var values = record.ToDto().Values;
        if ((version is not null && record.Version != version) || !definition.Fields.Any(field => field is { Id: "transferred", Type: "boolean" }) ||
            values.GetValueOrDefault("transferred").ValueKind == JsonValueKind.True == transferred) return;
        values["transferred"] = WorkspaceJson.Element(transferred);
        record.Values = WorkspaceJson.Write(values);
        record.Version++;
    }

    private async Task<PluTransferDto> Add(string batchId, string recordId, string account, PluDraft? draft, string state, string message)
    {
        var row = New(batchId, recordId, account, draft, state, message);
        db.PluTransfers.Add(row);
        await Save();
        return ToDto(row);
    }

    private static PluTransferRow New(string batchId, string recordId, string account, PluDraft? draft, string state, string? message) => new()
    {
        Id = Guid.NewGuid().ToString("N"), BatchId = batchId, RecordId = recordId, Account = account, State = state, Message = message,
        Draft = draft is null ? null : WorkspaceJson.Write(draft), CreatedAt = DateTime.UtcNow
    };

    private async Task Save()
    {
        await db.SaveChangesAsync();
        WorkspaceChanges.Notify(db);
    }

    private static PluTransferDto ToDto(PluTransferRow row) => new(row.Id, row.BatchId, row.RecordId, row.State,
        row.Draft is null ? null : WorkspaceJson.Read<PluDraft>(row.Draft), row.PluId, row.Message,
        DateTime.SpecifyKind(row.CreatedAt, DateTimeKind.Utc), row.CheckedAt is { } at ? DateTime.SpecifyKind(at, DateTimeKind.Utc) : null);

    private static DateOnly Date(string value) => DateOnly.ParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static string Value(RecordDto record, string field) => record.Values.GetValueOrDefault(field) switch
    {
        { ValueKind: JsonValueKind.String } value => value.GetString()!.Trim(),
        { ValueKind: JsonValueKind.Number } value => value.GetRawText(),
        _ => ""
    };

    private sealed class Local(RecordDto record)
    {
        public RecordDto Record { get; } = record;
        public DateTime? Start { get; } = Moment(record, "start");
        public DateTime? End { get; } = Moment(record, "end");
        public string Date => Start!.Value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        public string From => Start!.Value.ToString("HH:mm", CultureInfo.InvariantCulture);
        public string To => End!.Value.ToString("HH:mm", CultureInfo.InvariantCulture);
        public string Text(string field) => Record.Values.GetValueOrDefault(field) is { ValueKind: JsonValueKind.String } value ? value.GetString()! : "";
        public bool Flag(string field) => Record.Values.GetValueOrDefault(field).ValueKind == JsonValueKind.True;

        private static DateTime? Moment(RecordDto record, string field) => DateTime.TryParseExact(Value(record, field), "yyyy-MM-dd'T'HH:mm",
            CultureInfo.InvariantCulture, DateTimeStyles.None, out var moment) ? moment : null;
    }

    private const string Appeal = @"\A\s*(?:(?:Відповідь на Online-звернення|Ответ на Online-обращение|Answer to Online-appeal)\s+)?" +
        @"https?://support\.it-enterprise\.com/(?:Inner)?TaskDetails\.aspx\?TaskCode=[0-9]+\s*";
    [GeneratedRegex(Appeal + ";", RegexOptions.IgnoreCase)] private static partial Regex AppealPrefix();
    [GeneratedRegex(Appeal + @"[:;,–—-]?\s*(?:З:[^:\n]*:\s*)?", RegexOptions.IgnoreCase)] private static partial Regex AppealLink();
}
