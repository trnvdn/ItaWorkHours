using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace ItaWorkHours.Tests;

public sealed class PluTransferTests : IAsyncLifetime
{
    private const string Prefix = "Відповідь на Online-звернення https://support.it-enterprise.com/TaskDetails.aspx?TaskCode=77 ;";
    private readonly string file = Path.Combine(Path.GetTempPath(), "plu-" + Guid.NewGuid().ToString("N") + ".sqlite");
    private readonly PluTransferGate gate = new();
    private readonly FakeIta ita = new();
    private string? zone;
    private PluClient client = null!;
    private ItaClient tasks = null!;

    public async Task InitializeAsync()
    {
        client = new(ita, () => ita.Credentials);
        tasks = new(ita, () => ita.Credentials);
        await using var db = Db();
        await db.Database.MigrateAsync();
        await WorkspaceSeed.Initialize(db);
        await Task("t1", "1001", Prefix);
        ita.Rows.Add(new(1, "2026-12-01", "09:00", "10:00", 5, "старий рядок", "Д"));
    }

    public Task DisposeAsync()
    {
        SqliteConnection.ClearAllPools();
        foreach (var path in Directory.GetFiles(Path.GetDirectoryName(file)!, Path.GetFileName(file) + "*")) File.Delete(path);
        return System.Threading.Tasks.Task.CompletedTask;
    }

    [Fact]
    public async Task Creates_one_row_marks_record_and_verifies_it()
    {
        await Entry("a", text: "перший\nдругий  ");
        var result = await Transfer("a");

        Assert.Equal((PluTransferState.Created, 101L, null), (result.State, result.PluId!.Value, result.Message));
        var sent = Assert.Single(ita.Adds);
        Assert.Equal("""{"Record":{"date":"2026-12-22","time_from":"09:00","time_to":"10:00","kpld":1001,"description":"PREFIXперший\r\nдругий  ","placeWork":"Д"}}""",
            JsonSerializer.Serialize(JsonDocument.Parse(sent), new JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }).Replace(Prefix, "PREFIX"));
        Assert.True(await Transferred("a"));
        await using (var db = Db()) Assert.Equal("plu", Assert.Single(await db.RecordHistory.ToListAsync()).Source);
        Assert.Contains("Уже позначено", (await Plan("a")).Rows[0].Reason);
        Assert.Equal(PluTransferState.NotSent, (await Transfer("a", force: true)).State);
        Assert.Single(ita.Adds);
    }

    [Theory]
    [InlineData("Не задано ID PLD для коригування")]
    [InlineData("Неможливо добавити за вказаний період, т.я. PLU закрито до 30.11.2026 00:00:00 ")]
    public async Task Known_refusal_allows_another_attempt(string message)
    {
        await Entry("a");
        ita.Reply = () => (HttpStatusCode.OK, JsonSerializer.Serialize(new { Success = false, MessageError = message }));
        var result = await Transfer("a");
        Assert.Equal((PluTransferState.Refused, message.Trim()), (result.State, result.Message));
        Assert.False(await Transferred("a"));

        ita.Reply = null;
        Assert.Equal(PluTransferState.Created, (await Transfer("a")).State);
    }

    [Theory]
    [InlineData(200, """{"Success":false,"MessageError":"SQL помилка додавання запису в PLU. Помилку можна подивитись в журналі помилок"}""")]
    [InlineData(200, """{"Success":false,"MessageError":"Інше. PLU закрито до 30.11.2026"}""")]
    [InlineData(200, """{"Success":true,"MessageError":""}""")]
    [InlineData(200, """{"Success":true,"Id":0}""")]
    [InlineData(200, "<html>error</html>")]
    [InlineData(200, "null")]
    [InlineData(302, "")]
    [InlineData(401, "WRONG_TICKET")]
    [InlineData(429, "")]
    [InlineData(500, "An error occurred while performing the calculation.")]
    public async Task Anything_unclear_is_unknown_and_not_marked(int status, string body)
    {
        await Entry("a");
        ita.Reply = () => ((HttpStatusCode)status, body);
        Assert.Equal(PluTransferState.Unknown, (await Transfer("a")).State);
        Assert.False(await Transferred("a"));
        Assert.Single(ita.Adds);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task After_lost_response_plu_decides_whether_to_send_again(bool created)
    {
        await Entry("a");
        ita.Reply = () =>
        {
            if (created) ita.Rows.Add(new(200, "2026-12-22", "09:00", "10:00", 1001, Prefix + "опис", "Д"));
            throw new HttpRequestException("обрив");
        };
        Assert.Equal(PluTransferState.Unknown, (await Transfer("a")).State);
        Assert.False(await Transferred("a"));

        ita.Reply = null;
        if (created) Assert.Contains("уже є в PLU: №200", (await Plan("a")).Rows[0].Reason);
        Assert.Equal(created ? PluTransferState.NotSent : PluTransferState.Created, (await Transfer("a", force: true)).State);
        Assert.Equal(created ? 1 : 2, ita.Adds.Count);
    }

    [Fact]
    public async Task Timeout_is_unknown()
    {
        await Entry("a");
        ita.Reply = () => throw new TaskCanceledException();
        Assert.Contains("вчасно", (await Transfer("a")).Message);
    }

    [Theory]
    [InlineData(false, "не видно")]
    [InlineData(true, "відрізняється: місце.")]
    public async Task Created_row_that_does_not_match_is_reported(bool visible, string message)
    {
        await Entry("a");
        ita.Reply = () =>
        {
            if (visible) ita.Rows.Add(new(300, "2026-12-22", "09:00", "10:00", 1001, Prefix + "опис", "К"));
            return (HttpStatusCode.OK, """{"Success":true,"Id":300,"PluObj":null}""");
        };
        var result = await Transfer("a");
        Assert.Equal((PluTransferState.Unverified, 300L), (result.State, result.PluId!.Value));
        Assert.Contains(message, result.Message);
        Assert.True(await Transferred("a"));
    }

    [Fact]
    public async Task Only_the_flag_and_plu_decide_whether_to_send_again()
    {
        await Entry("a");
        await Transfer("a");
        await Change("a", "transferred", false);
        Assert.Contains("уже є в PLU: №101", (await Plan("a")).Rows[0].Reason);

        ita.Rows.RemoveAll(row => row.Id == 101);
        Assert.Equal((PluTransferState.Created, 102L), await Again());
        async Task<(string, long)> Again() { var result = await Transfer("a"); return (result.State, result.PluId!.Value); }
    }

    [Fact]
    public async Task Failed_reading_after_creation_does_not_lose_the_number()
    {
        await Entry("a");
        ita.AfterAdd = () => ita.Offline = true;
        var result = await Transfer("a");
        Assert.Equal((PluTransferState.Unverified, 101L), (result.State, result.PluId!.Value));
        Assert.True(await Transferred("a"));
    }

    [Fact]
    public async Task Record_changed_while_sending_is_not_marked_silently()
    {
        await Entry("a");
        ita.Wait = () => Change("a", "text", "новий опис");
        var result = await Transfer("a");
        Assert.Equal((PluTransferState.Created, 101L), (result.State, result.PluId!.Value));
        Assert.Contains("поставте її самі", result.Message);
        Assert.False(await Transferred("a"));
    }

    [Fact]
    public async Task Checking_again_sees_task_corrected_in_ita()
    {
        await Entry("a");
        ita.Period = """{"TaskCode":1001,"BeginDate":"2026-10-01","EndDate":"2026-11-30"}""";
        ita.Orders[1001] = "8-МЗ";
        Assert.Contains("заплановано на", (await Plan("a")).Rows[0].Reason);
        ita.Period = """{"TaskCode":1001,"BeginDate":"2026-10-01","EndDate":"2026-12-31"}""";
        Assert.Contains("8-МЗ", (await Plan("a")).Rows[0].Reason);
        ita.Orders.Clear();
        Assert.Null((await Plan("a")).Rows[0].Reason);
    }

    [Fact]
    public async Task Second_window_cannot_send_while_first_is_waiting()
    {
        await Entry("a");
        var plan = await Plan("a");
        var started = new TaskCompletionSource();
        var release = new TaskCompletionSource();
        ita.Wait = async () => { started.SetResult(); await release.Task; };
        var first = Send(plan);
        await started.Task;
        Assert.Equal(409, (await Assert.ThrowsAsync<WorkspaceException>(() => Send(plan))).Status);
        release.SetResult();
        Assert.Equal(PluTransferState.Created, (await first).State);
        Assert.Single(ita.Adds);
    }

    [Fact]
    public async Task Anything_changed_after_preview_stops_sending()
    {
        await Entry("text");
        await Entry("code", "11:00", "12:00", task: "t1");
        await Entry("overlap", "13:00", "14:00");
        await Entry("account", "15:00", "16:00");
        var text = await Plan("text");
        await Change("text", "text", "інший опис");
        Assert.Contains("змінилися", (await Send(text)).Message);

        var code = await Plan("code");
        await Change("t1", "code", "1002");
        Assert.Contains("змінилися", (await Send(code)).Message);
        await Change("t1", "code", "1001");

        var overlap = await Plan("overlap");
        ita.Rows.Add(new(50, "2026-12-22", "13:30", "15:00", 9, "хтось", "Д"));
        Assert.Contains("Перетин із PLU 13:30–15:00", (await Send(overlap)).Message);

        var account = await Plan("account");
        ita.Credentials = new("other", "password");
        Assert.Contains("Обліковий запис ITA змінився", (await Send(account)).Message);
        Assert.Empty(ita.Adds);
    }

    [Fact]
    public async Task Plan_explains_every_skipped_record()
    {
        await Task("nocode", "", null);
        await Task("inner", "1003", null);
        ita.WorkLogNames[1003] = "Звичайна назва без посилання";
        await Task("offline", "1004", null);
        await Entry("transferred", "01:00", "01:10", extra: """, "transferred": true""");
        await Entry("fromA", "01:20", "01:30", extra: """, "entryFromA": true""");
        await Entry("nocode-entry", "01:40", "01:50", task: "nocode");
        await Entry("noend", "02:00", null);
        await Entry("backwards", "02:30", "02:20");
        await Entry("blank", "03:00", "03:10", text: " ");
        await Entry("long", "03:20", "03:30", text: new string('я', 255 - Prefix.Length));
        await Entry("fits", "03:40", "03:50", text: "\n" + new string('я', 254 - Prefix.Length));
        await Entry("cross1", "04:00", "04:30");
        await Entry("cross2", "04:20", "04:50");
        await Entry("exists", "05:00", "05:10", text: "вже є");
        await Entry("moved", "06:00", "06:10", text: "зсунутий");
        await Entry("inner-entry", "07:00", "07:10", task: "inner");
        await Entry("offline-entry", "08:00", "08:10", task: "offline");
        await Entry("inner-link", "08:20", "08:30", task: "inner", text: "https://support.it-enterprise.com/InnerTaskDetails.aspx?TaskCode=1: текст");
        ita.Rows.Add(new(60, "2026-12-22", "05:00", "05:10", 1001, "вже є", "Д"));
        ita.Rows.Add(new(61, "2026-12-22", "10:00", "10:10", 1001, Prefix + "зсунутий", "Д"));
        string[] ids = ["transferred", "fromA", "nocode-entry", "noend", "backwards", "blank", "long", "fits", "cross1", "exists", "moved",
            "inner-entry", "offline-entry", "inner-link"];
        var plan = (await Service().Plan(ids, "Д", zone, default)).Rows.ToDictionary(row => row.RecordId);

        string?[] expected = ["Уже позначено", "«А»", "немає числового коду", "початок або кінець", "пізніше", "порожній", "має 255 символів", null,
            "Перетин із записом журналу 04:20–04:50", "уже є в PLU: №60", "час не збігається: 10:00–10:10", null, "Не вдалося перевірити задачу", null];
        foreach (var (id, reason) in ids.Zip(expected))
        {
            if (reason is null) Assert.Null(plan[id].Reason);
            else Assert.Contains(reason, plan[id].Reason);
        }
        Assert.Equal(["exists", "problem", "overlap", "exists", "exists", null],
            new[] { "transferred", "fromA", "cross1", "exists", "moved", "fits" }.Select(id => plan[id].Kind));
        Assert.Equal("опис", plan["inner-entry"].Draft!.Text);
        Assert.StartsWith("https://support.it-enterprise.com/InnerTaskDetails", plan["inner-link"].Draft!.Text);
        Assert.Empty(ita.Adds);
    }

    [Theory]
    [InlineData("", "немає замовлення")]
    [InlineData("8-МЗ  ", "замовлення 8-МЗ")]
    [InlineData(null, "не знайшла задачу")]
    public async Task Unusable_order_is_never_sent(string? order, string reason)
    {
        await Entry("a");
        ita.Orders[1001] = order;
        Assert.Contains(reason, (await Plan("a")).Rows[0].Reason);
        Assert.Equal(PluTransferState.NotSent, (await Transfer("a", force: true)).State);
        Assert.Empty(ita.Adds);
    }

    [Theory]
    [InlineData("/Date(1790812800257)/", "/Date(1795996800257)/", "01.10.2026–30.11.2026", "запис за 22.12.2026")]
    [InlineData("2026-10-01T00:00:00", "2026-11-30T00:00:00", "01.10.2026–30.11.2026", "запис за 22.12.2026")]
    [InlineData("2026-12-23", "2026-12-31", "23.12.2026–31.12.2026", "заплановано на")]
    [InlineData("2026-12-22", "2026-12-22", "22.12.2026–22.12.2026", null)]
    [InlineData("/Date(-62135596800000)/", "2026-11-30", "без обмежень", null)]
    [InlineData("2027-01-01", "0001-01-01T00:00:00", "без обмежень", null)]
    [InlineData(null, "2026-11-30", null, null)]
    [InlineData("2026-10-01", "незрозуміло", null, null)]
    public async Task Task_period_works_like_in_ita(string? from, string? to, string? shown, string? reason)
    {
        await Entry("a");
        ita.Period = JsonSerializer.Serialize(new { TaskCode = 1001, BeginDate = from, EndDate = to });
        var row = (await Plan("a")).Rows[0];
        Assert.Equal(shown, row.Period);
        if (reason is null) Assert.Null(row.Reason);
        else Assert.Contains(reason, row.Reason);
        Assert.Equal(reason is null ? PluTransferState.Created : PluTransferState.NotSent, (await Transfer("a", force: true)).State);
        Assert.Equal(reason is null ? 1 : 0, ita.Adds.Count);
    }

    [Theory]
    [InlineData("null")]
    [InlineData("""{"TaskCode":5,"BeginDate":"2026-10-01","EndDate":"2026-11-30"}""")]
    [InlineData("<html>")]
    [InlineData(null)]
    public async Task Unknown_period_is_reported_and_does_not_block(string? body)
    {
        await Entry("a");
        ita.Period = body;
        var row = (await Plan("a")).Rows[0];
        Assert.Null(row.Period);
        Assert.Null(row.Reason);
    }

    [Fact]
    public async Task Employee_code_is_asked_again_for_another_account()
    {
        await Entry("a");
        await Entry("b", "11:00", "12:00");
        await Plan("a");
        await Plan("b");
        Assert.Equal(["user"], ita.Employees);
        ita.Credentials = new("other", "password");
        await Plan("a");
        Assert.Equal(["user", "other"], ita.Employees);
    }

    [Theory]
    [InlineData("X", 0, "виключено")]
    [InlineData("C", 2, "закрито замовником")]
    [InlineData("C", 0, null)]
    [InlineData("N", 2, null)]
    [InlineData("#", 2, null)]
    public async Task Closed_tasks_are_skipped(string status, int taskType, string? reason)
    {
        await Entry("a");
        (ita.Status, ita.TaskType) = (status, taskType);
        var plan = await Plan("a");
        if (reason is null) Assert.Null(plan.Rows[0].Reason);
        else Assert.Contains(reason, plan.Rows[0].Reason);
    }

    [Fact]
    public async Task Order_is_shown_before_sending()
    {
        await Entry("a");
        Assert.Equal("2244-13-7", (await Plan("a")).Rows[0].Order);
    }

    [Theory]
    [InlineData("Europe/Prague", "2026-12-22", "09:00", "10:00", "2026-12-22 10:00-11:00")]
    [InlineData("Europe/Prague", "2026-07-22", "09:00", "10:00", "2026-07-22 10:00-11:00")]
    [InlineData("Europe/Prague", "2026-12-22", "23:10", "23:50", "2026-12-23 00:10-00:50")]
    [InlineData("Europe/Prague", "2026-12-22", "22:30", "23:30", null)]
    [InlineData("UTC", "2026-07-22", "09:00", "10:00", "2026-07-22 12:00-13:00")]
    [InlineData("UTC", "2026-12-22", "09:00", "10:00", "2026-12-22 11:00-12:00")]
    [InlineData("Europe/Kyiv", "2026-12-22", "09:00", "10:00", "2026-12-22 09:00-10:00")]
    [InlineData(null, "2026-12-22", "09:00", "10:00", "2026-12-22 09:00-10:00")]
    public async Task Time_is_sent_in_kyiv_zone(string? source, string date, string from, string to, string? expected)
    {
        zone = source;
        ita.Rows.Add(new(2, "2026-07-20", "09:00", "10:00", 5, "старий рядок", "Д"));
        await Entry("a", from, to);
        await Change("a", "start", date + "T" + from);
        await Change("a", "end", date + "T" + to);
        if (expected is null) { Assert.Contains("через північ", (await Plan("a")).Rows[0].Reason); return; }
        Assert.Equal(PluTransferState.Created, (await Transfer("a")).State);
        var record = JsonDocument.Parse(Assert.Single(ita.Adds)).RootElement.GetProperty("Record");
        Assert.Equal(expected, $"{record.GetProperty("date")} {record.GetProperty("time_from")}-{record.GetProperty("time_to")}");
    }

    [Fact]
    public async Task Overlaps_are_compared_in_kyiv_zone()
    {
        zone = "Europe/Prague";
        ita.Rows.Add(new(50, "2026-12-22", "13:00", "15:30", 9, "хтось", "Д"));
        await Entry("after", "14:30", "15:55");
        await Entry("inside", "13:30", "14:30");
        Assert.Null((await Plan("after")).Rows[0].Reason);
        Assert.Contains("Перетин із PLU 13:00–15:30", (await Plan("inside")).Rows[0].Reason);
        zone = "немає";
        await Assert.ThrowsAsync<WorkspaceException>(() => Plan("after"));
    }

    [Fact]
    public async Task Same_work_with_other_time_is_already_in_plu()
    {
        zone = "Europe/Prague";
        ita.Rows.Add(new(60, "2026-12-22", "13:00", "15:30", 1001, "робота", "Д"));
        await Entry("full", "13:00", "14:30", text: "робота");
        var full = (await Plan("full")).Rows[0];
        Assert.Equal(("exists", "Запис уже є в PLU, але час не збігається: 13:00–15:30."), (full.Kind, full.Reason));

        // Той самий опис удруге за день: наявний рядок належить іншому запису й цьому не заважає.
        await Entry("morning", "12:00", "14:30", text: "робота");
        await Change("full", "start", "2026-12-22T16:00");
        await Change("full", "end", "2026-12-22T17:00");
        Assert.Null((await Plan("full")).Rows[0].Reason);
        Assert.Contains("уже є в PLU: №60", (await Plan("morning")).Rows[0].Reason);
    }

    [Fact]
    public async Task Line_breaks_count_as_two_characters()
    {
        await Entry("a", text: new string('я', 125 - Prefix.Length + 60) + "\n" + new string('я', 254 - 125 - 60 - 1));
        Assert.Contains("має 255 символів", (await Plan("a")).Rows[0].Reason);
    }

    [Fact]
    public async Task Empty_history_means_no_linked_performer()
    {
        ita.Rows.Clear();
        await Entry("a");
        Assert.Contains("інший", (await Assert.ThrowsAsync<WorkspaceException>(() => Plan("a"))).Message.Replace("іншого", "інший"));
    }

    private async Task<PluTransferResult> Transfer(string id, bool force = false)
    {
        var plan = await Plan(id);
        if (!force) Assert.Null(plan.Rows[0].Reason);
        return await Send(plan with { Rows = [plan.Rows[0] with { Draft = plan.Rows[0].Draft ?? new("2026-12-22", "09:00", "10:00", 1001, "опис", "Д") }] });
    }

    private Task<PluPlan> Plan(string id) => Service().Plan([id], "Д", zone, default);
    private Task<PluTransferResult> Send(PluPlan plan) =>
        Service().Send(new(plan.Rows[0].RecordId, plan.Rows[0].Version, plan.Rows[0].Draft, plan.UserName, zone), default);
    private PluTransfers Service() => new(Db(), client, tasks, gate);
    private WorkspaceDb Db() => new(new DbContextOptionsBuilder<WorkspaceDb>().UseSqlite("Data Source=" + file).Options);

    private Task Task(string id, string code, string? prefix) => Insert(id, "tasks", JsonSerializer.Serialize(new { title = id, code, pluPrefix = prefix }));
    private Task Entry(string id, string start = "09:00", string? end = "10:00", string text = "опис", string task = "t1", string extra = "") =>
        Insert(id, "journal", $$"""{"text":{{JsonSerializer.Serialize(text)}},"task":"{{task}}","start":"2026-12-22T{{start}}"{{(end is null ? "" : $",\"end\":\"2026-12-22T{end}\"")}}{{extra}}}""");

    private async Task Insert(string id, string entity, string values)
    {
        await using var db = Db();
        db.Records.Add(new() { Id = id, EntityId = entity, Values = values, CreatedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();
    }

    private async Task Change<T>(string id, string field, T value)
    {
        await using var db = Db();
        var row = (await db.Records.FindAsync(id))!;
        var values = row.ToDto().Values;
        values[field] = WorkspaceJson.Element(value);
        (row.Values, row.Version) = (WorkspaceJson.Write(values), row.Version + (id == "t1" ? 0 : 1));
        await db.SaveChangesAsync();
    }

    private async Task<bool> Transferred(string id)
    {
        await using var db = Db();
        return (await db.Records.FindAsync(id))!.ToDto().Values.GetValueOrDefault("transferred").ValueKind == JsonValueKind.True;
    }

    private sealed record Row(long Id, string Date, string From, string To, int Code, string Text, string Place);

    private sealed class FakeIta : HttpMessageHandler, IHttpClientFactory
    {
        public ItaCredentials Credentials { get; set; } = new("user", "password");
        public List<Row> Rows { get; } = [];
        public List<string> Adds { get; } = [];
        public Dictionary<int, string> WorkLogNames { get; } = new() { [1001] = "Назва", [1002] = "Назва" };
        public string Status { get; set; } = "";
        public int TaskType { get; set; }
        public string? Period { get; set; } = """{"TaskCode":0}""";
        public List<string> Employees { get; } = [];
        private string user = "";
        public Dictionary<int, string?> Orders { get; } = [];
        public Func<(HttpStatusCode Status, string Body)>? Reply { get; set; }
        public Func<Task>? Wait { get; set; }
        public Action? AfterAdd { get; set; }
        public bool Offline { get; set; }

        public HttpClient CreateClient(string name) => new(this, disposeHandler: false) { BaseAddress = new Uri("https://ita.test/ws/api/") };

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            if (Offline) throw new HttpRequestException("offline");
            var path = request.RequestUri!.AbsolutePath["/ws/api/".Length..];
            var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken);
            if (path == "login") user = JsonDocument.Parse(body).RootElement.GetProperty("login").GetString()!;
            if (path == "login") return Json($$"""{"Success":true,"UserName":"{{JsonDocument.Parse(body).RootElement.GetProperty("login")}}","Ticket":"t"}""");
            Assert.Equal("t", Assert.Single(request.Headers.GetValues("Ticket")));
            if (path == "_CLAUDE.PLDTASK.GET")
            {
                var code = JsonDocument.Parse(body).RootElement.GetProperty("taskCode").GetInt32();
                return WorkLogNames.TryGetValue(code, out var name)
                    ? Json(JsonSerializer.Serialize(new { code, title = "Назва", type = "internal", taskType = TaskType, status = Status, workLogName = name })) : new(HttpStatusCode.NotFound);
            }
            if (path == "PLDWEB.GETUSERPARAMETERS")
            {
                Employees.Add(user);
                return Json(JsonSerializer.Serialize(new { Code = "K" + user, IsMainSupportCenter = true }));
            }
            if (path == "PLDWEB.GETINNERTASK")
            {
                Assert.False(JsonDocument.Parse(body).RootElement.GetProperty("FromReadOnlyBase").GetBoolean());
                Assert.Equal("K" + user, JsonDocument.Parse(body).RootElement.GetProperty("EmployeeCode").GetString());
                return Period is null ? new(HttpStatusCode.Forbidden) : Json(Period);
            }
            if (path == "_PLUEDITOR_GETPLD")
            {
                var code = int.Parse(Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(request.RequestUri.Query)["kpld"]!);
                var order = Orders.GetValueOrDefault(code, "2244-13-7 ");
                return Json(order is null ? "[]" : JsonSerializer.Serialize(new[] { new { kpld = code, npld = "Назва", pldObjCode = "OBJ", pldKzaj = order } }));
            }
            if (path == "_PLUEDITOR_GET")
            {
                var query = Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(request.RequestUri.Query);
                var rows = Rows.Where(row => string.CompareOrdinal(row.Date, query["dateFrom"]) >= 0 && string.CompareOrdinal(row.Date, query["dateTo"]) <= 0);
                return Json(JsonSerializer.Serialize(rows.Select(row => new { id = row.Id, date = row.Date, time_from = row.From, time_to = row.To,
                    kpld = row.Code, description = row.Text.TrimEnd(), placeWork = row.Place })));
            }
            Assert.Equal("_PLUEDITOR_ADD", path);
            Assert.Equal(HttpMethod.Post, request.Method);
            Adds.Add(body);
            if (Wait is not null) await Wait();
            if (Reply is not null)
            {
                var (status, reply) = Reply();
                return new(status) { Content = new StringContent(reply, Encoding.UTF8, "application/json") };
            }
            var record = JsonDocument.Parse(body).RootElement.GetProperty("Record");
            var id = 100 + Adds.Count;
            Rows.Add(new(id, record.GetProperty("date").GetString()!, record.GetProperty("time_from").GetString()!, record.GetProperty("time_to").GetString()!,
                record.GetProperty("kpld").GetInt32(), record.GetProperty("description").GetString()!, record.GetProperty("placeWork").GetString()!));
            AfterAdd?.Invoke();
            return Json($$"""{"Success":true,"Id":{{id}},"PluObj":null,"MessageError":""}""");
        }

        private static HttpResponseMessage Json(string body) => new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
    }
}
