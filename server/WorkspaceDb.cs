using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace ItaWorkHours;

public sealed class WorkspaceDb(DbContextOptions<WorkspaceDb> options) : DbContext(options)
{
    public DbSet<EntityRow> Entities => Set<EntityRow>();
    public DbSet<RecordRow> Records => Set<RecordRow>();
    public DbSet<PreferencesRow> Preferences => Set<PreferencesRow>();
    public DbSet<PluTransferRow> PluTransfers => Set<PluTransferRow>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        model.Entity<EntityRow>().Property(x => x.Version).IsConcurrencyToken();
        model.Entity<RecordRow>().Property(x => x.Version).IsConcurrencyToken();
        model.Entity<RecordRow>().HasOne<EntityRow>().WithMany().HasForeignKey(x => x.EntityId)
            .OnDelete(DeleteBehavior.Restrict);
        model.Entity<PluTransferRow>().Ignore(x => x.Active);
        model.Entity<PluTransferRow>().HasIndex(x => x.RecordId).IsUnique().HasFilter(PluTransferRow.ActiveFilter);
        model.Entity<PluTransferRow>().HasIndex(x => x.PluId).IsUnique();
        model.Entity<PluTransferRow>().HasIndex(x => x.CreatedAt);
    }
}

public sealed class EntityRow
{
    public string Id { get; set; } = "";
    public string Definition { get; set; } = "";
    public int Version { get; set; } = 1;
}

public sealed class RecordRow
{
    public string Id { get; set; } = "";
    public string EntityId { get; set; } = "";
    public string Values { get; set; } = "";
    public int Version { get; set; } = 1;
    public DateTime CreatedAt { get; set; }
}

public sealed class PreferencesRow
{
    public int Id { get; set; }
    public string Settings { get; set; } = "";
}

public record EntityDefinition(string Name, string Singular, string Icon, string TitleFieldId,
    FieldDefinition[] Fields, ViewDefinition[] Views, ButtonDefinition[] Buttons, string? CopyFieldId = null, string? CardCopyFieldId = null);
public record FieldDefinition(string Id, string Name, string Type, bool Required = false,
    string[]? Options = null, string? TargetEntityId = null, string? StartFieldId = null, string? EndFieldId = null);
public record ViewDefinition(string Id, string Name, string[] Columns, string? GroupBy = null,
    string? SortBy = null, bool Descending = false, FilterDefinition[]? Filters = null, bool MatchAny = false,
    ViewTimeZone? TimeZone = null, StatDefinition[]? Stats = null, Dictionary<string, ColumnStyle>? ColumnStyles = null);
public record StatDefinition(string Id, string Title, bool Enabled, string? Aggregation, string? FieldId = null,
    string Scope = "view", FilterDefinition[]? Filters = null, bool MatchAny = false, string? DateFieldId = null,
    string Window = "all", string? Per = null, string? Format = null, string? Expression = null);
public record ColumnStyle(bool Bold = false, bool Italic = false, string? Color = null, string? Background = null,
    string? Align = null);
public record ViewTimeZone(string Source, string Target);
public record FilterDefinition(string FieldId, string Operator, JsonElement? Value = null);
public record ButtonDefinition(string Id, string Name, string Action, string? TargetEntityId, Assignment[] Assignments);
public record Assignment(string FieldId, string Source, JsonElement? Value = null);
public record WorkspacePreferences(bool Search = true, bool Totals = true, bool Buttons = true,
    bool Shortcuts = true, bool CollapseGroups = true, bool Duplicate = true, bool Use12HourClock = false,
    AppearancePreference? Appearance = null, Dictionary<string, string[]>? ShortcutBindings = null,
    bool CompactWidth = false, Dictionary<string, Dictionary<string, int>>? ColumnWidths = null,
    string DurationFormat = "words", string SidebarMode = "open", string DateInputCheck = "block",
    string DateInputCorrection = "reject", bool DateInputAutoAdvance = true, string[]? NonWorkingDays = null);
public record TableLayoutInput(bool? CompactWidth, string? ViewKey, string? FieldId, int? Width);
public record AppearancePreference(string Theme, string CustomBase, Dictionary<string, string>? Colors,
    string? Font = null, string? MonoFont = null, Dictionary<string, int>? Sizes = null);
public record ClockPreference(bool Use12HourClock);
public record EntityDto(string Id, int Version, EntityDefinition Definition);
public record RecordDto(string Id, string EntityId, int Version, DateTime CreatedAt, Dictionary<string, JsonElement> Values);
public record EntityInput(int? Version, EntityDefinition Definition);
public record RecordInput(int? Version, Dictionary<string, JsonElement> Values);

internal static class WorkspaceJson
{
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);
    public static string Write<T>(T value) => JsonSerializer.Serialize(value, Options);
    public static T Read<T>(string value) => JsonSerializer.Deserialize<T>(value, Options)!;
    public static JsonElement Element<T>(T value) => JsonSerializer.SerializeToElement(value, Options);
    public static EntityDto ToDto(this EntityRow row) => new(row.Id, row.Version, Read<EntityDefinition>(row.Definition));
    public static RecordDto ToDto(this RecordRow row) => new(row.Id, row.EntityId, row.Version,
        DateTime.SpecifyKind(row.CreatedAt, DateTimeKind.Utc), Read<Dictionary<string, JsonElement>>(row.Values));
}
