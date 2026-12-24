using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace ItaWorkHours;

internal sealed record PluEntry(long Id, string Date, string From, string To, int Code, string Text,
    string ObjectCode, string OrderCode, string Place);
internal sealed record PluDraft(string Date, string From, string To, int Code, string Text, string Place);
/// <summary>Планові строки задачі. Порожня межа в ITA не заповнена.</summary>
internal sealed record PluPeriod(DateOnly? From, DateOnly? To);
internal sealed record PluAdded(string State, long? Id, string? Message);
internal sealed record PluDay(string Date, string From, string? To, string? Total);
internal sealed record PluTask(string Code, string Title, string ObjectCode, string OrderCode);
internal sealed record PluJournal(string UserName, PluEntry[] Entries, int Skipped, PluDay[] Days, string? DaysError);

/// <summary>Журнал PLU через мобільні розрахунки PluEditor.</summary>
internal sealed partial class PluClient(IHttpClientFactory factory, Func<ItaCredentials> loadCredentials) : IDisposable
{
    public const string ClientName = "PLU";
    public const int MaxDays = 62;
    public const int MaxTasks = 100;
    private readonly ItaSession session = new(loadCredentials);
    private Employee? employee;

    public async Task<PluJournal> Journal(DateOnly from, DateOnly to, CancellationToken cancellationToken)
    {
        var period = $"dateFrom={from:yyyy-MM-dd}&dateTo={to:yyyy-MM-dd}";
        var (entries, skipped, userName) = await Entries(from, to, cancellationToken);
        // Не паралельно: із хибним паролем два запити означали б дві невдалі спроби входу.
        var (days, error) = await Days(period, cancellationToken);
        return new(userName, entries, skipped, days, error);
    }

    public async Task<(PluEntry[] Entries, int Skipped, string UserName)> Entries(DateOnly from, DateOnly to, CancellationToken cancellationToken)
    {
        var (rows, userName) = await Read<EntryRow>($"_PLUEDITOR_GET?dateFrom={from:yyyy-MM-dd}&dateTo={to:yyyy-MM-dd}", cancellationToken);
        var entries = rows.Select(ToEntry).OfType<PluEntry>().OrderBy(entry => entry.Date, StringComparer.Ordinal)
            .ThenBy(entry => entry.From, StringComparer.Ordinal).ThenBy(entry => entry.Id).ToArray();
        return (entries, rows.Length - entries.Length, userName);
    }

    /// <summary>
    /// Створює рядок PLU. Запит надсилається рівно один раз: повтор після збою міг би створити дубль.
    /// Усе, крім чіткого успіху та двох відмов, які ITA дає до запису, означає невідомий результат.
    /// </summary>
    public async Task<PluAdded> Add(PluDraft draft)
    {
        using var client = factory.CreateClient(ClientName);
        ItaLogin login;
        try
        {
            var credentials = session.Credentials();
            login = session.Cached(credentials) ?? await session.Login(client, credentials, null, CancellationToken.None);
        }
        catch (WorkspaceException error) { return new(PluTransferRow.NotSent, null, error.Message); }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or JsonException)
        {
            return new(PluTransferRow.NotSent, null, "Не вдалося увійти в ITA. Запис не надіслано.");
        }

        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, "_PLUEDITOR_ADD")
            {
                Content = JsonContent.Create(new { Record = new { date = draft.Date, time_from = draft.From, time_to = draft.To, kpld = draft.Code,
                    description = draft.Text.ReplaceLineEndings("\r\n"), placeWork = draft.Place } }, options: JsonSerializerOptions.Default)
            };
            request.Headers.Add("Ticket", login.Ticket);
            using var response = await client.SendAsync(request);
            if (!response.IsSuccessStatusCode) return Unclear($"ITA відповіла помилкою HTTP {(int)response.StatusCode}.");
            var result = JsonSerializer.Deserialize<AddResponse>(await response.Content.ReadAsStringAsync(), ItaSession.Json);
            if (result is { Success: true, Id: > 0 }) return new(PluTransferRow.Created, result.Id, null);
            var message = Clean(result?.MessageError);
            if (result is { Success: false } && Refusal().IsMatch(message)) return new(PluTransferRow.Refused, null, message);
            return Unclear(message.Length == 0 ? "ITA повернула незрозумілу відповідь." : "ITA відповіла: " + message[..Math.Min(message.Length, 300)]);
        }
        catch (OperationCanceledException) { return Unclear("ITA не відповіла вчасно."); }
        catch (HttpRequestException) { return Unclear("Зв’язок з ITA обірвався."); }
        catch (JsonException) { return Unclear("ITA повернула незрозумілу відповідь."); }

        static PluAdded Unclear(string reason) => new(PluTransferRow.Unknown, null, reason + " Рядок міг створитися.");
    }

    // Лише ці дві відмови ITA повертає до створення рядка.
    [GeneratedRegex(@"\A(?:Не задано ID PLD для коригування|Неможливо добавити за вказаний період, т\.я\. PLU закрито до [0-9.:/ -]+)\z")]
    private static partial Regex Refusal();

    public async Task<PluTask[]> Tasks(string? query, CancellationToken cancellationToken)
    {
        var text = query?.Trim() ?? "";
        // Коди, менші за 1 000 000, розрахунок знаходить лише за параметром kpld.
        var code = int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var number) ? number : 0;
        var (rows, _) = await Read<TaskRow>(
            $"_PLUEDITOR_GETPLD?q={(code > 0 ? "" : Uri.EscapeDataString(text))}&kpld={code.ToString(CultureInfo.InvariantCulture)}",
            cancellationToken);
        return rows.Where(row => row.Kpld > 0).Take(MaxTasks).Select(row => new PluTask(
            row.Kpld.ToString(CultureInfo.InvariantCulture), Clean(row.Npld), Clean(row.PldObjCode), Clean(row.PldKzaj))).ToArray();
    }

    // СКД лише доповнює журнал: його помилка не ховає записи PLU.
    private async Task<(PluDay[] Days, string? Error)> Days(string period, CancellationToken cancellationToken)
    {
        try
        {
            var (rows, _) = await Read<DayRow>("_PLUEDITOR_GETSKD?" + period, cancellationToken);
            var unreadable = rows.Count(row => !DateTime.TryParse(row.DateFrom, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out _));
            return (rows.Select(ToDay).OfType<PluDay>().OrderBy(day => day.Date, StringComparer.Ordinal).ToArray(),
                unreadable > 0 ? $"ITA повернула дні в незрозумілому форматі: {unreadable}." : null);
        }
        catch (WorkspaceException error) { return ([], error.Message); }
    }

    /// <summary>Планові строки задачі або null, якщо ITA їх не віддала. Лише читання, тим самим розрахунком, що й сайт підтримки.</summary>
    public async Task<PluPeriod?> Period(int code, CancellationToken cancellationToken)
    {
        // Код працівника належить входу: після зміни облікового запису питаємо його знову.
        if (employee is not { } known || session.Cached(session.Credentials()) != known.Login)
        {
            var (user, login) = await Request<UserRow>("PLDWEB.GETUSERPARAMETERS", new { }, One<UserRow>, cancellationToken);
            if (string.IsNullOrWhiteSpace(user.Code)) return null;
            employee = known = new(login, user.Code);
        }
        var (task, _) = await Request<PeriodRow>("PLDWEB.GETINNERTASK", new { TaskCode = code, EmployeeCode = known.Code, FromReadOnlyBase = true }, One<PeriodRow>, cancellationToken);
        return task.TaskCode == code && Planned(task.BeginDate, out var from) && Planned(task.EndDate, out var to) ? new(from, to) : null;
    }

    // Дата 0001-01-01 означає незаповнену межу. Нерозбірлива чи відсутня дата — що строки невідомі.
    private static bool Planned(string? value, out DateOnly? date)
    {
        date = null;
        DateOnly day;
        if (JsonDate().Match(value ?? "") is { Success: true } match && long.TryParse(match.Groups[1].Value, CultureInfo.InvariantCulture, out var milliseconds) &&
            milliseconds is >= -62135596800000 and <= 253402300799999)
            day = DateOnly.FromDateTime(DateTimeOffset.FromUnixTimeMilliseconds(milliseconds).UtcDateTime);
        else if (value is not { Length: >= 10 } || !DateOnly.TryParseExact(value[..10], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out day)) return false;
        if (day.Year > 1) date = day;
        return true;
    }

    [GeneratedRegex(@"\A/Date\((-?[0-9]{1,15})\)/\z")] private static partial Regex JsonDate();

    private async Task<(T[] Rows, string UserName)> Read<T>(string path, CancellationToken cancellationToken)
    {
        var (rows, login) = await Request<T[]>(path, null, Rows<T>, cancellationToken);
        return (rows, login.UserName);
    }

    // Повтор після нового входу безпечний лише тому, що всі запити тут читають дані.
    private async Task<(T Value, ItaLogin Login)> Request<T>(string path, object? body, Func<string, T?> parse, CancellationToken cancellationToken) where T : class
    {
        var credentials = session.Credentials();
        using var client = factory.CreateClient(ClientName);
        try
        {
            var cached = session.Cached(credentials);
            var login = cached ?? await session.Login(client, credentials, null, cancellationToken);
            var (value, status) = await Send(client, path, body, parse, login, cancellationToken);
            if (value is null && cached is not null)
            {
                login = await session.Login(client, credentials, cached, cancellationToken);
                (value, status) = await Send(client, path, body, parse, login, cancellationToken);
            }
            if (value is not null) return (value, login);
            throw status switch
            {
                HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden =>
                    new WorkspaceException("ITA не надала доступу до журналу PLU для цього облікового запису.", 502),
                HttpStatusCode.NotFound => new WorkspaceException("Мобільні розрахунки журналу PLU недоступні на сервері ITA.", 502),
                _ => ItaSession.UnexpectedResponse()
            };
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new WorkspaceException("ITA не відповіла вчасно. Перевірте, що ви у внутрішній мережі, і повторіть.", 504);
        }
        catch (HttpRequestException)
        {
            throw new WorkspaceException("Не вдалося з’єднатися з ITA. Перевірте, що ви у внутрішній мережі.", 502);
        }
        catch (JsonException) { throw ItaSession.UnexpectedResponse(); }
    }

    private static async Task<(T? Value, HttpStatusCode Status)> Send<T>(HttpClient client, string path, object? body, Func<string, T?> parse, ItaLogin login,
        CancellationToken cancellationToken) where T : class
    {
        using var request = new HttpRequestMessage(body is null ? HttpMethod.Get : HttpMethod.Post, path);
        if (body is not null) request.Content = JsonContent.Create(body, options: JsonSerializerOptions.Default);
        request.Headers.Add("Ticket", login.Ticket);
        using var response = await client.SendAsync(request, cancellationToken);
        if (!response.IsSuccessStatusCode) return (null, response.StatusCode);
        return (parse(await response.Content.ReadAsStringAsync(cancellationToken)), response.StatusCode);
    }

    private static T? One<T>(string payload) where T : class, new()
    {
        try
        {
            using var document = JsonDocument.Parse(payload);
            var root = document.RootElement;
            return root.ValueKind switch
            {
                JsonValueKind.String => One<T>(root.GetString()!),
                JsonValueKind.Object => root.Deserialize<T>(ItaSession.Json),
                // Задача недоступна: це відповідь, а не протермінований вхід.
                JsonValueKind.Null => new T(),
                _ => null
            };
        }
        catch (JsonException) { return null; }
    }

    // Розрахунок СКД віддає вже серіалізований рядок, тому масив може прийти як JSON усередині JSON.
    private static T[]? Rows<T>(string payload)
    {
        try
        {
            using var document = JsonDocument.Parse(payload);
            var root = document.RootElement;
            if (root.ValueKind == JsonValueKind.String) return Rows<T>(root.GetString()!);
            return root.ValueKind == JsonValueKind.Array ? root.Deserialize<T[]>(ItaSession.Json) : null;
        }
        catch (JsonException) { return null; }
    }

    private static PluEntry? ToEntry(EntryRow row)
    {
        if (row.Id <= 0 || Day(row.Date) is not { } date || Time(row.TimeFrom) is not { } from || Time(row.TimeTo) is not { } to)
            return null;
        return new(row.Id, date, from, to, row.Kpld, Clean(row.Description).ReplaceLineEndings("\n"),
            Clean(row.ObjCode), Clean(row.KzajCode), Clean(row.PlaceWork));
    }

    private static PluDay? ToDay(DayRow row)
    {
        if (Moment(row.DateFrom) is not { } from) return null;
        var to = Moment(row.DateTo);
        return new(from.Date, from.Time, to?.Time, to is null || string.IsNullOrWhiteSpace(row.TotalTime) ? null : row.TotalTime.Trim());
    }

    // Незавершений день СКД приходить із датою 0001-01-01.
    private static (string Date, string Time)? Moment(string? value) =>
        DateTime.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var moment) && moment.Year > 1
            ? (moment.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), moment.ToString("HH:mm", CultureInfo.InvariantCulture))
            : null;

    private static string? Day(string? value) =>
        DateOnly.TryParseExact(value?.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _) ? value!.Trim() : null;

    private static string? Time(string? value) =>
        TimeOnly.TryParseExact(value?.Trim(), ["HH:mm", "H:mm", "HH:mm:ss"], CultureInfo.InvariantCulture, DateTimeStyles.None, out var time)
            ? time.ToString("HH:mm", CultureInfo.InvariantCulture) : null;

    private static string Clean(string? value) => value?.Trim() ?? "";

    public void Dispose() => session.Dispose();

    private sealed record EntryRow(long Id, [property: JsonPropertyName("time_from")] string? TimeFrom,
        [property: JsonPropertyName("time_to")] string? TimeTo, string? Date, int Kpld, string? ObjCode, string? KzajCode,
        string? Description, string? PlaceWork);
    private sealed record Employee(ItaLogin Login, string Code);
    private sealed record UserRow { public string? Code { get; init; } }
    private sealed record PeriodRow
    {
        public int TaskCode { get; init; }
        public string? BeginDate { get; init; }
        public string? EndDate { get; init; }
    }
    private sealed record AddResponse(bool? Success, long? Id, string? MessageError);
    private sealed record DayRow(string? DateFrom, string? DateTo, string? TotalTime);
    private sealed record TaskRow(int Kpld, string? Npld, string? PldObjCode, string? PldKzaj);
}

internal static class PluApi
{
    public static void MapPlu(this WebApplication app)
    {
        var plu = app.MapGroup("/api/ita/plu").RequireLocalRequest();
        plu.MapGet("/journal", async (string? from, string? to, PluClient client, CancellationToken cancellationToken) =>
        {
            if (!Date(from, out var first) || !Date(to, out var last) || last < first || last.DayNumber - first.DayNumber >= PluClient.MaxDays)
                throw new WorkspaceException($"Вкажіть період до {PluClient.MaxDays} днів.");
            return Results.Ok(await client.Journal(first, last, cancellationToken));
        });
        plu.MapGet("/tasks", async (string? q, PluClient client, CancellationToken cancellationToken) =>
            q?.Length > 200 ? throw new WorkspaceException("Запит задовгий.") : Results.Ok(await client.Tasks(q, cancellationToken)));

        plu.MapGet("/transfers", async (PluTransfers transfers) => Results.Ok(await transfers.List()));
        plu.MapPost("/transfers/plan", async (PluPlanInput input, PluTransfers transfers, CancellationToken cancellationToken) =>
            Results.Ok(await transfers.Plan(input.RecordIds, input.Place, cancellationToken)));
        plu.MapPost("/transfers", async (PluSendInput input, PluTransfers transfers, CancellationToken cancellationToken) =>
            Results.Ok(await transfers.Send(input, cancellationToken)));
        plu.MapPost("/transfers/skipped", async (PluSkippedInput input, PluTransfers transfers) => Results.Ok(await transfers.Skip(input)));
        plu.MapPost("/transfers/{id}/refresh", async (string id, PluTransfers transfers) => Results.Ok(await transfers.Refresh(id)));
        plu.MapPost("/transfers/{id}/check", async (string id, PluTransfers transfers) => Results.Ok(await transfers.Check(id)));
        plu.MapPost("/transfers/{id}/resolve", async (string id, PluResolveInput input, PluTransfers transfers) =>
            Results.Ok(await transfers.Resolve(id, input.PluId)));
    }

    private static bool Date(string? value, out DateOnly date) =>
        DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out date);
}
