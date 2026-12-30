using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging;
using Xunit;

namespace ItaWorkHours.Tests;

public sealed class WorkspaceApiTests : IAsyncLifetime
{
    private const string Sent = """{"text":"опис","task":"TASK","start":"2026-12-22T09:00","end":"2026-12-22T10:00","transferred":true}""";
    private readonly string folder = Directory.CreateTempSubdirectory("api-").FullName;
    private WebApplication app = null!;
    private HttpClient http = null!;
    private string task = null!;

    public async Task InitializeAsync()
    {
        var builder = WebApplication.CreateBuilder(["--DatabaseFile", Path.Combine(folder, "t.sqlite"), "--urls", "http://127.0.0.1:0"]);
        builder.Logging.ClearProviders();
        app = WorkspaceHost.Build(builder, envFile: Path.Combine(folder, ".env"));
        await WorkspaceHost.Initialize(app);
        await app.StartAsync();
        http = new() { BaseAddress = new(app.Urls.Single() + "/api/") };
        task = (await Create("tasks", """{"title":"Задача"}""")).GetProperty("id").GetString()!;
    }

    public async Task DisposeAsync()
    {
        http.Dispose();
        await app.DisposeAsync();
        SqliteConnection.ClearAllPools();
        Directory.Delete(folder, true);
    }

    [Fact]
    public async Task Transferred_record_is_locked_until_the_flag_is_cleared()
    {
        var id = Id(await Create("journal", Sent));
        Assert.Equal(HttpStatusCode.Conflict, (await Put(id, 1, Sent.Replace("опис", "інший"))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Put(id, 1, Sent.Replace(",\"end\":\"2026-12-22T10:00\"", ""))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await http.DeleteAsync($"entities/journal/records/{id}?version=1")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Put(id, 1, Sent)).StatusCode);

        // Форма розблоковується одразу, тож зняту позначку й нові значення можна зберегти разом.
        Assert.Equal(HttpStatusCode.OK, (await Put(id, 2, Sent.Replace("опис", "інший").Replace("true", "false"))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Put(id, 3, Sent.Replace("опис", "третій"))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Put(id, 4, Sent)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Put(id, 4, Sent, unlock: true)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Put(id, 5, Sent.Replace("true", "false"))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await http.DeleteAsync($"entities/journal/records/{id}?version=6")).StatusCode);
    }

    [Fact]
    public async Task Deleting_task_does_not_touch_transferred_records()
    {
        var other = Id(await Create("tasks", """{"title":"Інша"}"""));
        var id = Id(await Create("journal", Sent));
        foreach (var mode in new[] { "cascade", "replace&replacementId=" + other })
        {
            var response = await http.DeleteAsync($"entities/tasks/records/{task}?version=1&mode={mode}");
            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            Assert.Contains("передано в ITA — 1", (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("detail").GetString());
        }
        await Put(id, 1, Sent.Replace("true", "false"));
        Assert.Equal(HttpStatusCode.OK, (await http.DeleteAsync($"entities/tasks/records/{task}?version=1&mode=replace&replacementId={other}")).StatusCode);
    }

    [Fact]
    public async Task History_keeps_only_changes_of_the_record()
    {
        var id = Id(await Create("journal", Sent.Replace("true", "false")));
        Assert.Empty(await History(id));

        await Put(id, 1, Sent.Replace("true", "false"));
        Assert.Empty(await History(id));

        await Put(id, 2, """{"text":"інший","task":"TASK","start":"2026-12-22T09:00"}""");
        await Put(id, 3, """{"text":"інший","task":"TASK","start":"2026-12-22T09:00","transferred":true}""");
        var items = await History(id);
        Assert.Equal(["""{"fieldId":"transferred","before":false,"after":true}"""], Changes(items[0]));
        Assert.Equal(["""{"fieldId":"text","before":"опис","after":"інший"}""", """{"fieldId":"end","before":"2026-12-22T10:00","after":null}"""], Changes(items[1]));
        Assert.All(items, item => Assert.Equal("app", item.GetProperty("source").GetString()));
        Assert.InRange(items[0].GetProperty("changedAt").GetDateTimeOffset(), DateTimeOffset.UtcNow.AddMinutes(-1), DateTimeOffset.UtcNow);
        Assert.Equal(HttpStatusCode.NotFound, (await http.GetAsync($"entities/tasks/records/{id}/history")).StatusCode);

        // Відхилена зміна в історію не потрапляє, а видалений запис забирає історію із собою.
        await Put(id, 4, Sent);
        Assert.Equal(2, (await History(id)).Length);
        await Put(id, 4, Sent.Replace("true", "false"));
        Assert.Equal(HttpStatusCode.NoContent, (await http.DeleteAsync($"entities/journal/records/{id}?version=5")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await http.GetAsync($"entities/journal/records/{id}/history")).StatusCode);
    }

    [Fact]
    public async Task Reassigning_records_of_deleted_task_is_in_history()
    {
        var other = Id(await Create("tasks", """{"title":"Інша"}"""));
        var id = Id(await Create("journal", Sent.Replace("true", "false")));
        await http.DeleteAsync($"entities/tasks/records/{task}?version=1&mode=replace&replacementId={other}");
        Assert.Equal([$$"""{"fieldId":"task","before":"{{task}}","after":"{{other}}"}"""], Changes(Assert.Single(await History(id))));
    }

    private async Task<JsonElement[]> History(string id) => (await http.GetFromJsonAsync<JsonElement[]>($"entities/journal/records/{id}/history"))!;
    private static string[] Changes(JsonElement item) => item.GetProperty("changes").EnumerateArray()
        .Select(change => JsonSerializer.Serialize(change, new JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping })).ToArray();
    private static string Id(JsonElement record) => record.GetProperty("id").GetString()!;
    private JsonElement Values(string json) => JsonDocument.Parse(json.Replace("TASK", task)).RootElement;

    private async Task<JsonElement> Create(string entity, string values)
    {
        var response = await http.PostAsJsonAsync($"entities/{entity}/records", new { values = Values(values) });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private Task<HttpResponseMessage> Put(string id, int version, string values, bool unlock = false, string entity = "journal") =>
        http.PutAsJsonAsync($"entities/{entity}/records/{id}", new { values = Values(values), version, unlock });
}
