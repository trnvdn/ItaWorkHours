using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using ModelContextProtocol;
using Xunit;

namespace ItaWorkHours.Tests;

public sealed class WorklogMcpTests : IAsyncLifetime
{
    private readonly string file = Path.Combine(Path.GetTempPath(), "mcp-" + Guid.NewGuid().ToString("N") + ".sqlite");
    private WorklogTools tools = null!;

    public async Task InitializeAsync()
    {
        tools = new(new Factory(Db));
        await using var db = Db();
        await db.Database.MigrateAsync();
        await WorkspaceSeed.Initialize(db);
        db.Records.Add(new() { Id = "t1", EntityId = "tasks", Values = """{"title":"Задача","code":"1001"}""", CreatedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();
    }

    public Task DisposeAsync()
    {
        SqliteConnection.ClearAllPools();
        foreach (var path in Directory.GetFiles(Path.GetTempPath(), Path.GetFileName(file) + "*")) File.Delete(path);
        return Task.CompletedTask;
    }

    [Theory]
    [InlineData("")]
    [InlineData(""","generated":false""")]
    [InlineData(""","generated":true""")]
    public async Task Every_added_entry_is_marked(string extra)
    {
        var id = await Append("09:00", "10:00", extra: extra);
        Assert.True(await Flag(id, "generated"));
        Assert.Equal(id, await Append("09:00", "10:00", extra: extra));
    }

    [Fact]
    public async Task Retry_finds_entry_added_before_marking_was_enforced()
    {
        await Insert("old", """{"text":"опис","task":"t1","start":"2026-12-22T09:00","end":"2026-12-22T10:00","transferred":false,"generated":false,"entryFromA":false}""");
        Assert.Equal("old", await Append("09:00", "10:00"));
    }

    [Fact]
    public async Task Marked_entry_is_editable_only_when_allowed()
    {
        var id = await Append("09:00", "10:00");
        Assert.Contains("Дозволити MCP", (await Assert.ThrowsAsync<McpException>(() => Rewrite(id, 1))).Message);
        await Allow();
        await Rewrite(id, 1);
        Assert.Equal("новий опис", (await Values(id))["text"].GetString());
        Assert.True(await Flag(id, "generated"));
        await Rewrite(id, 2, "ще раз");
        Assert.Equal("ще раз", (await Values(id))["text"].GetString());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Transferred_entry_is_never_editable(bool generated)
    {
        await Allow();
        await Insert("sent", $$"""{"text":"опис","task":"t1","start":"2026-12-22T09:00","end":"2026-12-22T10:00","transferred":true,"generated":{{(generated ? "true" : "false")}}}""");
        Assert.Contains("передано в ITA", (await Assert.ThrowsAsync<McpException>(() => Rewrite("sent", 1))).Message);
        Assert.Equal("опис", (await Values("sent"))["text"].GetString());
    }

    [Fact]
    public async Task Entry_made_by_hand_is_editable_and_becomes_marked()
    {
        await Insert("own", """{"text":"опис","task":"t1","start":"2026-12-22T09:00","end":"2026-12-22T10:00"}""");
        await Rewrite("own", 1);
        Assert.True(await Flag("own", "generated"));
        await using var db = Db();
        var item = Assert.Single(await db.RecordHistory.ToListAsync());
        Assert.Equal(("own", "mcp"), (item.RecordId, item.Source));
        Assert.Equal(["text", "generated"], WorkspaceJson.Read<FieldChange[]>(item.Changes).Select(change => change.FieldId));
    }

    [Fact]
    public async Task Outdated_database_is_updated_before_writing()
    {
        await using (var db = Db()) await db.GetService<IMigrator>().MigrateAsync("20261224150405_DropPluTransfers");
        var id = await Append("09:00", "10:00");
        await Allow();
        await Rewrite(id, 1);
        await using var updated = Db();
        Assert.Empty(await updated.Database.GetPendingMigrationsAsync());
        Assert.Single(await updated.RecordHistory.ToListAsync());
    }

    [Fact]
    public async Task Foreign_database_is_left_untouched()
    {
        var other = file + ".other";
        await using (var connection = new SqliteConnection("Data Source=" + other))
        {
            await connection.OpenAsync();
            await using var command = new SqliteCommand("CREATE TABLE Mine (Id INTEGER)", connection);
            await command.ExecuteNonQueryAsync();
        }
        WorkspaceDb Foreign() => new(new DbContextOptionsBuilder<WorkspaceDb>().UseSqlite("Data Source=" + other).Options);
        tools = new(new Factory(Foreign));
        Assert.Contains("Це не база", (await Assert.ThrowsAsync<McpException>(() => Append("09:00", "10:00"))).Message);
        await using var db = Foreign();
        Assert.Equal(["Mine"], await db.Database.SqlQuery<string>($"SELECT name AS \"Value\" FROM sqlite_master WHERE type = 'table'").ToListAsync());
    }

    [Theory]
    [InlineData("Автогенерація", "Внесено через MCP")]
    [InlineData("Моя назва", "Моя назва")]
    public async Task Migration_renames_only_the_default_field_name(string before, string after)
    {
        await using var db = Db();
        await db.GetService<IMigrator>().MigrateAsync("20261224150405_DropPluTransfers");
        var row = await db.Entities.SingleAsync(entity => entity.Id == "journal");
        var definition = row.ToDto().Definition;
        row.Definition = WorkspaceJson.Write(definition with { Fields = definition.Fields.Select(field => field.Id == "generated" ? field with { Name = before } : field).ToArray() });
        await db.SaveChangesAsync();
        await db.Database.MigrateAsync();
        await using var fresh = Db();
        var migrated = (await fresh.Entities.SingleAsync(entity => entity.Id == "journal")).ToDto().Definition;
        Assert.Equal(after, migrated.Fields.Single(field => field.Id == "generated").Name);
        Assert.Equal(definition.Fields.Length, migrated.Fields.Length);
    }

    private async Task<string> Append(string from, string to, string text = "опис", string extra = "")
    {
        var values = $$"""{"text":"{{text}}","task":"t1","start":"2026-12-22T{{from}}","end":"2026-12-22T{{to}}"{{extra}}}""";
        var result = await tools.Append([WorkspaceJson.Read<Dictionary<string, JsonElement>>(values)]);
        return JsonDocument.Parse(result).RootElement[0].GetProperty("id").GetString()!;
    }

    private Task<string> Rewrite(string id, int version, string text = "новий опис") =>
        tools.Replace([new(id, version, new() { ["text"] = WorkspaceJson.Element(text) })], []);

    private async Task Allow()
    {
        await using var db = Db();
        var row = await db.Preferences.SingleAsync();
        row.Settings = WorkspaceJson.Write(WorkspaceJson.Read<WorkspacePreferences>(row.Settings) with { McpEditGenerated = true });
        await db.SaveChangesAsync();
    }

    private async Task Insert(string id, string values)
    {
        await using var db = Db();
        db.Records.Add(new() { Id = id, EntityId = "journal", Values = values, CreatedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();
    }

    private async Task<Dictionary<string, JsonElement>> Values(string id)
    {
        await using var db = Db();
        return (await db.Records.FindAsync(id))!.ToDto().Values;
    }

    private async Task<bool> Flag(string id, string field) => (await Values(id)).GetValueOrDefault(field).ValueKind == JsonValueKind.True;
    private WorkspaceDb Db() => new(new DbContextOptionsBuilder<WorkspaceDb>().UseSqlite("Data Source=" + file).Options);

    private sealed class Factory(Func<WorkspaceDb> create) : IDbContextFactory<WorkspaceDb>
    {
        public WorkspaceDb CreateDbContext() => create();
    }
}
