using System.Net;
using System.Text;
using System.Text.Json;
using Xunit;

namespace ItaWorkHours.Tests;

public sealed class PluClientTests
{
    private static readonly DateOnly From = new(2026, 12, 21);
    private static readonly DateOnly To = new(2026, 12, 23);

    [Fact]
    public async Task Journal_normalizes_rows_and_reports_unreadable_ones()
    {
        var ita = new FakeIta
        {
            Journal = """
                [{"id":2,"time_from":"10:00","time_to":"11:30 ","date":"2026-12-22","kpld":1768886,"description":"рядок\r\nдругий  ","objCode":"OBJ ","kzajCode":null,"placeWork":""},
                 {"id":1,"time_from":"9:05","time_to":"10:00","date":"2026-12-22","kpld":1,"description":null},
                 {"id":3,"time_from":"??","time_to":"10:00","date":"2026-12-22","kpld":1}]
                """
        };
        var journal = await ita.Client().Journal(From, To, default);

        Assert.Equal([1L, 2L], journal.Entries.Select(entry => entry.Id));
        Assert.Equal("09:05", journal.Entries[0].From);
        Assert.Equal("рядок\nдругий", journal.Entries[1].Text);
        Assert.Equal(("11:30", "OBJ", ""), (journal.Entries[1].To, journal.Entries[1].ObjectCode, journal.Entries[1].OrderCode));
        Assert.Equal(1, journal.Skipped);
        Assert.Equal("Тестовий Користувач", journal.UserName);
        Assert.Contains("_PLUEDITOR_GET?dateFrom=2026-12-21&dateTo=2026-12-23", ita.Requests);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Days_accept_array_and_json_inside_string(bool wrapped)
    {
        const string days = """
            [{"DateFrom":"2026-12-22T09:14:14","DateTo":"2026-12-22T18:02:00","TotalTime":"8 год 5 хв"},
             {"DateFrom":"2026-12-23T09:00:00","DateTo":"0001-01-01T00:00:00","TotalTime":""},
             {"DateFrom":"0001-01-01T00:00:00","DateTo":"0001-01-01T00:00:00","TotalTime":""}]
            """;
        var journal = await new FakeIta { Days = wrapped ? JsonSerializer.Serialize(days) : days }.Client().Journal(From, To, default);

        Assert.Equal([new PluDay("2026-12-22", "09:14", "18:02", "8 год 5 хв"), new PluDay("2026-12-23", "09:00", null, null)], journal.Days);
        Assert.Null(journal.DaysError);
    }

    [Theory]
    [InlineData("""[{"DateFrom":"/Date(1766394854000)/","DateTo":"/Date(1766426520000)/"}]""")]
    [InlineData("""[{"from":"2026-12-22T09:14:14"}]""")]
    public async Task Unreadable_days_are_reported(string days)
    {
        var journal = await new FakeIta { Days = days }.Client().Journal(From, To, default);
        Assert.Empty(journal.Days);
        Assert.Contains("незрозумілому форматі: 1", journal.DaysError);
    }

    [Fact]
    public async Task Failed_days_do_not_hide_the_journal()
    {
        var journal = await new FakeIta { Journal = Row(7), DaysStatus = HttpStatusCode.InternalServerError }.Client().Journal(From, To, default);
        Assert.Equal(7, Assert.Single(journal.Entries).Id);
        Assert.NotNull(journal.DaysError);
    }

    [Theory]
    [InlineData(HttpStatusCode.Unauthorized, "")]
    [InlineData(HttpStatusCode.OK, "<html>login</html>")]
    public async Task Expired_ticket_logs_in_once_and_retries(HttpStatusCode status, string body)
    {
        var ita = new FakeIta { Journal = Row(7) };
        using var client = ita.Client();
        await client.Journal(From, To, default);
        ita.Expire(status, body);
        var journal = await client.Journal(From, To, default);

        Assert.Single(journal.Entries);
        Assert.Equal(2, ita.Logins);
    }

    [Fact]
    public async Task Fresh_ticket_without_access_is_not_retried()
    {
        var ita = new FakeIta { JournalStatus = HttpStatusCode.Forbidden };
        var error = await Assert.ThrowsAsync<WorkspaceException>(() => ita.Client().Journal(From, To, default));
        Assert.Contains("не надала доступу", error.Message);
        Assert.Equal(1, ita.Logins);
    }

    [Fact]
    public async Task Wrong_password_is_tried_once()
    {
        var ita = new FakeIta { LoginSucceeds = false };
        await Assert.ThrowsAsync<WorkspaceException>(() => ita.Client().Journal(From, To, default));
        Assert.Equal(1, ita.Logins);
    }

    [Fact]
    public async Task Another_user_never_gets_the_previous_ticket()
    {
        var ita = new FakeIta { Journal = Row(7) };
        using var client = ita.Client();
        await client.Journal(From, To, default);
        ita.Credentials = new ItaCredentials("second", "password");
        await client.Journal(From, To, default);

        Assert.Equal(["ticket-first-1", "ticket-second-2"], ita.Tickets.Distinct());
    }

    [Fact]
    public async Task Missing_credentials_make_no_requests()
    {
        var ita = new FakeIta { Credentials = new ItaCredentials(null, null) };
        var error = await Assert.ThrowsAsync<WorkspaceException>(() => ita.Client().Journal(From, To, default));
        Assert.Equal(503, error.Status);
        Assert.Empty(ita.Requests);
    }

    [Fact]
    public async Task Unreachable_server_gives_a_clear_message()
    {
        var error = await Assert.ThrowsAsync<WorkspaceException>(() => new FakeIta { Offline = true }.Client().Journal(From, To, default));
        Assert.Contains("внутрішній мережі", error.Message);
    }

    [Theory]
    [InlineData("  123456 ", "_PLUEDITOR_GETPLD?q=&kpld=123456")]
    [InlineData("облік & час", "_PLUEDITOR_GETPLD?q=%D0%BE%D0%B1%D0%BB%D1%96%D0%BA%20%26%20%D1%87%D0%B0%D1%81&kpld=0")]
    [InlineData("   ", "_PLUEDITOR_GETPLD?q=&kpld=0")]
    public async Task Task_search_uses_exact_code_or_escaped_text(string query, string expected)
    {
        var ita = new FakeIta();
        var task = Assert.Single(await ita.Client().Tasks(query, default));
        Assert.Equal(new PluTask("123456", "Назва", "OBJ", "1-2"), task);
        Assert.Contains(expected, ita.Requests);
    }

    private static string Row(long id) =>
        $$"""[{"id":{{id}},"time_from":"09:00","time_to":"10:00","date":"2026-12-22","kpld":1,"description":"т"}]""";

    private sealed class FakeIta : HttpMessageHandler, IHttpClientFactory
    {
        public string Journal { get; init; } = "[]";
        public HttpStatusCode JournalStatus { get; init; } = HttpStatusCode.OK;
        public string Days { get; init; } = "[]";
        public HttpStatusCode DaysStatus { get; init; } = HttpStatusCode.OK;
        public bool LoginSucceeds { get; init; } = true;
        public bool Offline { get; init; }
        public ItaCredentials Credentials { get; set; } = new("first", "password");
        public int Logins { get; private set; }
        public List<string> Requests { get; } = [];
        public List<string> Tickets { get; } = [];
        private (string Ticket, HttpStatusCode Status, string Body)? expired;

        public PluClient Client() => new(this, () => Credentials);
        public void Expire(HttpStatusCode status, string body) => expired = (Tickets[^1], status, body);
        public HttpClient CreateClient(string name) =>
            new(this, disposeHandler: false) { BaseAddress = new Uri("https://ita.test/ws/api/") };

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            if (Offline) throw new HttpRequestException("offline");
            var path = request.RequestUri!.PathAndQuery["/ws/api/".Length..];
            Requests.Add(path);
            if (path == "login")
            {
                Logins++;
                var login = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(cancellationToken)).RootElement.GetProperty("login");
                return Reply(HttpStatusCode.OK, LoginSucceeds
                    ? $$"""{"Success":true,"Id":"X","UserName":"Тестовий Користувач","Ticket":"ticket-{{login}}-{{Logins}}"}""" : """{"Success":false}""");
            }
            Assert.Equal(HttpMethod.Get, request.Method);
            var ticket = Assert.Single(request.Headers.GetValues("Ticket"));
            Tickets.Add(ticket);
            if (expired is { } old && old.Ticket == ticket) return Reply(old.Status, old.Body);
            return path.Split('?')[0] switch
            {
                "_PLUEDITOR_GET" => Reply(JournalStatus, Journal),
                "_PLUEDITOR_GETSKD" => Reply(DaysStatus, Days),
                "_PLUEDITOR_GETPLD" => Reply(HttpStatusCode.OK, """[{"kpld":123456,"npld":"Назва ","pldObjCode":"OBJ","pldKzaj":"1-2 "},{"kpld":0}]"""),
                _ => throw new InvalidOperationException("Несподіваний запит: " + path)
            };
        }

        private static HttpResponseMessage Reply(HttpStatusCode status, string body) =>
            new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
    }
}
