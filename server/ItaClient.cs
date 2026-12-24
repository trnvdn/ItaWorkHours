using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using HtmlAgilityPack;

namespace ItaWorkHours;

internal sealed class ItaClient(IHttpClientFactory factory, Func<ItaCredentials> loadCredentials) : IDisposable
{
    private readonly ItaSession session = new(loadCredentials);

    public async Task<ItaTask?> Find(int code, CancellationToken cancellationToken)
    {
        var credentials = session.Credentials();

        using var client = factory.CreateClient("ITA");
        try
        {
            var cached = session.Cached(credentials);
            var current = cached ?? await session.Login(client, credentials, null, cancellationToken);
            var result = await Lookup(client, code, current.Ticket, cancellationToken);
            if (result is null && cached is not null)
            {
                current = await session.Login(client, credentials, cached, cancellationToken);
                result = await Lookup(client, code, current.Ticket, cancellationToken);
            }
            if (result is null) return null;
            if (result.Code != code || string.IsNullOrWhiteSpace(result.Title))
                throw ItaSession.UnexpectedResponse();

            var page = result.Type?.Equals("internal", StringComparison.OrdinalIgnoreCase) == true
                ? "InnerTaskDetails.aspx" : "TaskDetails.aspx";
            return new ItaTask(
                code.ToString(CultureInfo.InvariantCulture), result.Title.Trim(), PlainText(result.BodyHtml),
                $"https://support.it-enterprise.com/{page}?TaskCode={code.ToString(CultureInfo.InvariantCulture)}",
                result.WorkLogName?.Trim() ?? "",
                // Online, OnlineConsultant, PhoneConsultant, PublishedTask: лише для них ITA сама додає посилання на задачу,
                // коли в найменуванні для журналу його немає.
                result.TaskType is 2 or 4 or 5 or 6
                    ? $"Відповідь на Online-звернення https://support.it-enterprise.com/TaskDetails.aspx?TaskCode={code.ToString(CultureInfo.InvariantCulture)} ;"
                    : "",
                result.TaskType ?? 0, result.Status?.Trim() ?? "", result.Plu);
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
            throw ItaSession.UnexpectedResponse();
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
        if (!response.IsSuccessStatusCode) throw ItaSession.UnexpectedResponse();
        var payload = await response.Content.ReadAsStringAsync(cancellationToken);
        if (string.IsNullOrWhiteSpace(payload)) return null;
        var task = JsonSerializer.Deserialize<TaskResponse>(payload, ItaSession.Json);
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

    public void Dispose() => session.Dispose();

    private sealed record TaskResponse(int Code, string? Type, int? TaskType, string? Title, string? BodyHtml, string? WorkLogName,
        string? Status, PluConditions? Plu);
}

internal sealed record ItaTask(string Code, string Title, string Description, string Url, string WorkLogName, string OwnPluPrefix,
    int TaskType, string Status, PluConditions? Plu);

/// <summary>Умови, за яких ITA приймає час за задачею. Дати — yyyy-MM-dd, порожня дата не обмежує.</summary>
internal sealed record PluConditions(string? PlannedFrom, string? PlannedTo, string? OrderFrom, string? OrderTo, string? OrderStatus,
    bool ProjectRequired, bool HasProject, bool SourceMissing);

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
