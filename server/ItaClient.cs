using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using HtmlAgilityPack;

namespace ItaWorkHours;

internal sealed class ItaClient(IHttpClientFactory factory, Func<ItaCredentials> loadCredentials) : IDisposable
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        NumberHandling = JsonNumberHandling.AllowReadingFromString
    };
    private readonly SemaphoreSlim loginLock = new(1, 1);
    private LoginSession? session;

    public async Task<ItaTask?> Find(int code, CancellationToken cancellationToken)
    {
        var credentials = loadCredentials();
        if (!credentials.Configured)
            throw new WorkspaceException("Вкажіть логін і пароль у Налаштуваннях → Інтеграція ITA та повторіть пошук.", 503);

        using var client = factory.CreateClient("ITA");
        try
        {
            var saved = Volatile.Read(ref session);
            var cached = saved?.Matches(credentials) == true ? saved : null;
            var current = cached ?? await GetTicket(client, credentials, null, cancellationToken);
            var result = await Lookup(client, code, current.Ticket, cancellationToken);
            if (result is null && cached is not null)
            {
                current = await GetTicket(client, credentials, cached, cancellationToken);
                result = await Lookup(client, code, current.Ticket, cancellationToken);
            }
            if (result is null) return null;
            if (result.Code != code || string.IsNullOrWhiteSpace(result.Title))
                throw UnexpectedResponse();

            var page = result.Type?.Equals("internal", StringComparison.OrdinalIgnoreCase) == true
                ? "InnerTaskDetails.aspx" : "TaskDetails.aspx";
            return new ItaTask(
                code.ToString(CultureInfo.InvariantCulture), result.Title.Trim(), PlainText(result.BodyHtml),
                $"https://support.it-enterprise.com/{page}?TaskCode={code.ToString(CultureInfo.InvariantCulture)}");
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new WorkspaceException("ITA не відповіла вчасно. Повторіть пошук.", 504);
        }
        catch (HttpRequestException)
        {
            throw new WorkspaceException("Не вдалося з’єднатися з ITA. Перевірте доступ до m2.it.ua.", 502);
        }
        catch (JsonException)
        {
            throw UnexpectedResponse();
        }
    }

    private async Task<LoginSession> GetTicket(HttpClient client, ItaCredentials credentials,
        LoginSession? expired, CancellationToken cancellationToken)
    {
        await loginLock.WaitAsync(cancellationToken);
        try
        {
            if (session is { } saved && saved.Matches(credentials) && saved != expired) return saved;
            Volatile.Write(ref session, null);
            using var response = await client.PostAsJsonAsync("login",
                new { login = credentials.Login, password = credentials.Password }, cancellationToken);
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                throw LoginFailed();
            if (!response.IsSuccessStatusCode) throw UnexpectedResponse();
            var login = await response.Content.ReadFromJsonAsync<LoginResponse>(Json, cancellationToken);
            if (login is null) throw UnexpectedResponse();
            if (!login.Success) throw LoginFailed();
            if (string.IsNullOrWhiteSpace(login.Ticket)) throw UnexpectedResponse();
            var authenticated = new LoginSession(credentials, login.Ticket);
            Volatile.Write(ref session, authenticated);
            return authenticated;
        }
        finally
        {
            loginLock.Release();
        }
    }

    private static async Task<TaskResponse?> Lookup(HttpClient client, int code, string ticket, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "_CLAUDE.PLDTASK.GET")
        {
            Content = JsonContent.Create(new { taskCode = code })
        };
        request.Headers.Add("Ticket", ticket);
        using var response = await client.SendAsync(request, cancellationToken);
        if (response.StatusCode is HttpStatusCode.NoContent or HttpStatusCode.NotFound or
            HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden) return null;
        if (!response.IsSuccessStatusCode) throw UnexpectedResponse();
        var payload = await response.Content.ReadAsStringAsync(cancellationToken);
        if (string.IsNullOrWhiteSpace(payload)) return null;
        var task = JsonSerializer.Deserialize<TaskResponse>(payload, Json);
        return task is { Code: > 0 } ? task : null;
    }

    private static string PlainText(string? html)
    {
        if (string.IsNullOrWhiteSpace(html)) return "";
        var document = new HtmlDocument { OptionMaxNestedChildNodes = 128 };
        document.LoadHtml(html);
        var text = new StringBuilder();
        AppendText(document.DocumentNode, text);
        return Regex.Replace(text.ToString(), @"\n[ \t\u00A0]*\n(?:[ \t\u00A0]*\n)*", "\n\n").Trim();
    }

    private static void AppendText(HtmlNode node, StringBuilder text)
    {
        if (node.Name is "head" or "script" or "style" or "template" || text.Length >= 100_000) return;
        if (node is HtmlTextNode value)
        {
            var decoded = WebUtility.HtmlDecode(value.Text);
            text.Append(decoded.AsSpan(0, Math.Min(decoded.Length, 100_000 - text.Length)));
            return;
        }
        var block = node.Name is "p" or "div" or "li" or "tr" or "h1" or "h2" or "h3" or "pre" or "blockquote";
        if (block && text.Length > 0 && text[^1] != '\n') text.Append('\n');
        if (node.Name == "br" && text.Length < 100_000) text.Append('\n');
        foreach (var child in node.ChildNodes) AppendText(child, text);
        if (block && text.Length is > 0 and < 100_000 && text[^1] != '\n') text.Append('\n');
    }

    private static WorkspaceException LoginFailed() =>
        new("ITA відхилила вхід. Перевірте логін і пароль у Налаштуваннях → Інтеграція ITA та повторіть пошук.", 502);
    private static WorkspaceException UnexpectedResponse() => new("ITA повернула неочікувану відповідь.", 502);
    public void Dispose() => loginLock.Dispose();

    private sealed class LoginSession(ItaCredentials credentials, string ticket)
    {
        public string Ticket { get; } = ticket;
        public bool Matches(ItaCredentials current) =>
            string.Equals(current.Login, credentials.Login, StringComparison.Ordinal) &&
            string.Equals(current.Password, credentials.Password, StringComparison.Ordinal);
    }

    private sealed record LoginResponse(bool Success, string? Ticket);
    private sealed record TaskResponse(int Code, string? Type, string? Title, string? BodyHtml);
}

internal sealed record ItaTask(string Code, string Title, string Description, string Url);

internal static class ItaApi
{
    public static void MapIta(this WebApplication app)
    {
        app.MapPost("/api/ita/tasks/lookup", async (LookupInput input, ItaClient client, CancellationToken cancellationToken) =>
        {
            var code = ParseCode(input.Code);
            if (code is null)
                return Results.Problem(detail: "Введіть числовий код ITA, PLD-код або посилання на задачу.", statusCode: 400);

            try
            {
                var task = await client.Find(code.Value, cancellationToken);
                return task is null
                    ? Results.Problem(detail: "Задачу в ITA не знайдено або доступ відсутній.", statusCode: 404)
                    : Results.Ok(task);
            }
            catch (WorkspaceException error)
            {
                return Results.Problem(detail: error.Message, statusCode: error.Status);
            }
        });
    }

    private static int? ParseCode(string? input)
    {
        var value = input?.Trim();
        if (string.IsNullOrEmpty(value) || value.Length > 2048) return null;
        if (Uri.TryCreate(value, UriKind.Absolute, out var link) &&
            link.Scheme is "http" or "https" &&
            link.Host.Equals("support.it-enterprise.com", StringComparison.OrdinalIgnoreCase) &&
            (link.AbsolutePath.Equals("/TaskDetails.aspx", StringComparison.OrdinalIgnoreCase) ||
             link.AbsolutePath.Equals("/InnerTaskDetails.aspx", StringComparison.OrdinalIgnoreCase)))
        {
            value = Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(link.Query)
                .GetValueOrDefault("TaskCode").ToString();
        }
        else
        {
            var match = Regex.Match(value, @"^PLD(?:\s*-\s*|\s+)([0-9]+)$", RegexOptions.IgnoreCase);
            if (match.Success) value = match.Groups[1].Value;
        }

        return int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var code) && code > 0 ? code : null;
    }

    private sealed record LookupInput(string? Code);
}
