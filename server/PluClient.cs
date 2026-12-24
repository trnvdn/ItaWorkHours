using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace ItaWorkHours;

internal sealed record PluEntry(long Id, string Date, string From, string To, int Code, string Text,
    string ObjectCode, string OrderCode, string Place);
internal sealed record PluDay(string Date, string From, string? To, string? Total);
internal sealed record PluTask(string Code, string Title, string ObjectCode, string OrderCode);
internal sealed record PluJournal(string UserName, PluEntry[] Entries, int Skipped, PluDay[] Days, string? DaysError);

/// <summary>Читання журналу PLU через мобільні розрахунки PluEditor. Методів запису тут навмисно немає.</summary>
internal sealed class PluClient(IHttpClientFactory factory, Func<ItaCredentials> loadCredentials) : IDisposable
{
    public const string ClientName = "PLU";
    public const int MaxDays = 62;
    public const int MaxTasks = 100;
    private readonly ItaSession session = new(loadCredentials);

    public async Task<PluJournal> Journal(DateOnly from, DateOnly to, CancellationToken cancellationToken)
    {
        var period = $"dateFrom={from:yyyy-MM-dd}&dateTo={to:yyyy-MM-dd}";
        var (rows, userName) = await Read<EntryRow>("_PLUEDITOR_GET?" + period, cancellationToken);
        var entries = rows.Select(ToEntry).OfType<PluEntry>().OrderBy(entry => entry.Date, StringComparer.Ordinal)
            .ThenBy(entry => entry.From, StringComparer.Ordinal).ThenBy(entry => entry.Id).ToArray();
        // Не паралельно: із хибним паролем два запити означали б дві невдалі спроби входу.
        var (days, error) = await Days(period, cancellationToken);
        return new(userName, entries, rows.Length - entries.Length, days, error);
    }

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

    // Повтор після нового входу безпечний лише тому, що всі запити тут читають дані.
    private async Task<(T[] Rows, string UserName)> Read<T>(string path, CancellationToken cancellationToken)
    {
        var credentials = session.Credentials();
        using var client = factory.CreateClient(ClientName);
        try
        {
            var cached = session.Cached(credentials);
            var login = cached ?? await session.Login(client, credentials, null, cancellationToken);
            var (rows, status) = await Send<T>(client, path, login, cancellationToken);
            if (rows is null && cached is not null)
            {
                login = await session.Login(client, credentials, cached, cancellationToken);
                (rows, status) = await Send<T>(client, path, login, cancellationToken);
            }
            if (rows is not null) return (rows, login.UserName);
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

    private static async Task<(T[]? Rows, HttpStatusCode Status)> Send<T>(HttpClient client, string path, ItaLogin login,
        CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, path);
        request.Headers.Add("Ticket", login.Ticket);
        using var response = await client.SendAsync(request, cancellationToken);
        if (!response.IsSuccessStatusCode) return (null, response.StatusCode);
        return (Rows<T>(await response.Content.ReadAsStringAsync(cancellationToken)), response.StatusCode);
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
    }

    private static bool Date(string? value, out DateOnly date) =>
        DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out date);
}
