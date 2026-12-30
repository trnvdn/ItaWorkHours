using System.Globalization;
using System.Text.Json;

namespace ItaWorkHours;

internal sealed class WorkspaceException(string message, int status = 400) : Exception(message)
{
    public int Status { get; } = status;
}

internal static class WorkspaceRules
{
    private static readonly string[] ShortcutActions =
        ["edit", "create", "duplicate", "delete", "previous", "next", "search", "clearSearch", "journal", "tasks", "view", "save", "settings", "rowPrevious", "rowNext", "previousEntity", "nextEntity", "copyField"];
    private static readonly System.Text.RegularExpressions.Regex ShortcutPattern = new(
        @"\A(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:Meta\+)?(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Arrow(?:Up|Down|Left|Right)|Escape|Tab|Space|Enter|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Slash|Backslash|IntlBackslash|Backquote|BracketLeft|BracketRight|Minus|Equal|Semicolon|Quote|Comma|Period|Numpad(?:[0-9]|Enter|Add|Subtract|Multiply|Divide|Decimal|Equal))\z");

    public static void ValidateShortcutBindings(Dictionary<string, string[]>? bindings)
    {
        if (bindings is null) return;
        Require(bindings.Keys.All(ShortcutActions.Contains),
            "Невідомий список дій для скорочень.");
        var assigned = new HashSet<string>(StringComparer.Ordinal);
        foreach (var keys in bindings.Values)
        {
            Require(keys is { Length: <= 4 }, "Для дії можна призначити до чотирьох комбінацій.");
            foreach (var key in keys!)
            {
                Require(key is { Length: <= 48 } && ShortcutPattern.IsMatch(key), "Непідтримувана комбінація клавіш.");
                Require(assigned.Add(key!), "Одна комбінація клавіш може виконувати лише одну дію.");
            }
        }
    }
    private static readonly string[] Presets = ["almanac", "paper", "graphite", "midnight"];
    private static readonly string[] ColorRoles =
        ["frame", "chrome", "sheet", "surface", "ink", "muted", "edge", "accent", "button", "buttonText", "danger", "success"];

    public static void ValidateAppearance(AppearancePreference? appearance)
    {
        if (appearance is null) return;
        Require((appearance.Theme == "custom" || Presets.Contains(appearance.Theme)) && Presets.Contains(appearance.CustomBase),
            "Виберіть доступну тему оформлення.");
        Require(appearance.Colors is null || appearance.Colors.All(pair => ColorRoles.Contains(pair.Key) && HexColor(pair.Value)),
            "Вкажіть кольори у форматі #RRGGBB.");
        Require(appearance.Font is null || FontFamilies.Contains(appearance.Font), "Виберіть доступний шрифт.");
        Require(appearance.MonoFont is null || MonoFonts.Contains(appearance.MonoFont), "Виберіть доступний моноширинний шрифт.");
        Require(appearance.Sizes is null || appearance.Sizes.All(pair => SizeRoles.Contains(pair.Key) && pair.Value is >= 70 and <= 160),
            "Розмір тексту має бути від 70% до 160%.");
    }
    private static readonly string[] FontFamilies =
        ["manrope", "inter", "segoe", "arial", "verdana", "tahoma", "georgia", "times"];
    private static readonly string[] MonoFonts = ["default", "jetbrains", "consolas", "courier"];
    private static readonly string[] SizeRoles = ["ui", "cell", "header", "heading", "mono"];
    private static bool HexColor(string? value) =>
        value is { Length: 7 } && value[0] == '#' && value.Skip(1).All(Uri.IsHexDigit);
    private static void ValidateColumnStyles(Dictionary<string, ColumnStyle>? styles, IReadOnlyDictionary<string, FieldDefinition> fields)
    {
        if (styles is null) return;
        Require(styles.All(pair => fields.ContainsKey(pair.Key) && pair.Value is not null &&
            (pair.Value.Color is null || HexColor(pair.Value.Color)) &&
            (pair.Value.Background is null || HexColor(pair.Value.Background)) &&
            pair.Value.Align is null or "left" or "center" or "right"),
            "Перевірте стилі колонок: кольори мають бути у форматі #RRGGBB, а вирівнювання — ліворуч, по центру або праворуч.");
    }
    private static readonly string[] Types =
        ["text", "longText", "number", "boolean", "date", "dateTime", "select", "relation", "multiRelation", "url", "duration", "taskDuration"];
    private static readonly string[] Icons = ["journal", "tasks", "folder", "people", "tag", "calendar"];

    public static void Require(bool condition, string message, int status = 400)
    {
        if (!condition) throw new WorkspaceException(message, status);
    }

    private static bool Named(string? value) => !string.IsNullOrWhiteSpace(value) && value.Length <= 120;
    private static bool Key(string? value) => value is { Length: > 0 and <= 64 } &&
        value.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_');

    private static void Unique<T>(T[] items, Func<T, string> getId, string message) where T : class =>
        Require(items.All(item => item is not null && Key(getId(item))) &&
                items.Select(getId).Distinct().Count() == items.Length, message);

    public static void ValidateDefinition(string id, EntityDefinition definition,
        IReadOnlyDictionary<string, EntityDefinition> entities, IReadOnlyDictionary<string, RecordDto> records)
    {
        Require(Named(definition.Name) && Named(definition.Singular), "Вкажіть назву сутності та назву одного запису.");
        Require(Icons.Contains(definition.Icon), "Виберіть доступну іконку.");
        if (definition.Fields is not { Length: > 0 } || definition.Views is not { Length: > 0 } || definition.Buttons is null)
            throw new WorkspaceException("Потрібні поля, подання та список кнопок.");

        Unique(definition.Fields, x => x.Id, "Ідентифікатори полів мають бути унікальними.");
        Unique(definition.Views, x => x.Id, "Ідентифікатори подань мають бути унікальними.");
        Unique(definition.Buttons, x => x.Id, "Ідентифікатори кнопок мають бути унікальними.");

        var fields = definition.Fields.ToDictionary(field => field.Id);
        Require(definition.TitleFieldId is not null && fields.TryGetValue(definition.TitleFieldId, out var title) &&
            title.Type is "text" or "longText", "Полем назви має бути текстове поле.");

        foreach (var copyFieldId in new[] { definition.CopyFieldId, definition.CardCopyFieldId })
            Require(copyFieldId is null || fields.TryGetValue(copyFieldId, out var copyField) &&
                copyField.Type is not ("duration" or "taskDuration"), "Поле для копіювання має бути збереженим полем цієї сутності.");

        foreach (var field in definition.Fields)
        {
            Require(Named(field.Name) && Types.Contains(field.Type), "Перевірте назви й типи полів.");
            if (field.Type == "select")
            {
                var options = field.Options ?? [];
                Require(options.Length > 0 && options.All(Named) && options.Distinct().Count() == options.Length,
                    $"Додайте унікальні варіанти для поля «{field.Name}».");
            }
            if (field.Type is "relation" or "multiRelation")
                Require(field.TargetEntityId is not null && entities.ContainsKey(field.TargetEntityId),
                    $"Виберіть цільову сутність для поля «{field.Name}».");
            if (field.Type == "taskDuration")
                Require(!field.Required, $"Поле «{field.Name}» обчислюється автоматично.");
            if (field.Type == "duration")
                Require(!field.Required && field.StartFieldId is not null && field.EndFieldId is not null &&
                    field.StartFieldId != field.EndFieldId &&
                    fields.GetValueOrDefault(field.StartFieldId)?.Type == "dateTime" &&
                    fields.GetValueOrDefault(field.EndFieldId)?.Type == "dateTime",
                    $"Для поля «{field.Name}» потрібні два різні поля дати й часу.");
        }

        foreach (var view in definition.Views)
        {
            Require(Named(view.Name) && view.Columns is { Length: > 0 } &&
                view.Columns.All(column => column is not null && fields.ContainsKey(column)) &&
                view.Columns.Distinct().Count() == view.Columns.Length &&
                (view.GroupBy is null || fields.ContainsKey(view.GroupBy)) &&
                (view.SortBy is null || fields.ContainsKey(view.SortBy)), "Перевірте назви й поля подань.");

            ValidateColumnStyles(view.ColumnStyles, fields);

            if (view.TimeZone is { } zone)
                Require(IsTimeZone(zone.Source) && IsTimeZone(zone.Target),
                    $"Виберіть дійсні вихідний і цільовий часові пояси для подання «{view.Name}».");

            ValidateFilters(view.Filters, fields, records);
            ValidateStats(view, fields, records);
        }

        foreach (var button in definition.Buttons)
        {
            if (!Named(button.Name) || button.Action is not ("create" or "update") || button.Assignments is null)
                throw new WorkspaceException("Перевірте назву, дію та значення кнопки.");

            var target = button.Action == "update" || button.TargetEntityId == id
                ? definition : button.TargetEntityId is null ? null : entities.GetValueOrDefault(button.TargetEntityId);
            if (target is null) throw new WorkspaceException($"Виберіть цільову сутність для кнопки «{button.Name}».");
            Unique(button.Assignments, x => x.FieldId, $"Кнопка «{button.Name}» має повторювані поля.");
            Require(button.Action == "create" || button.Assignments.Length > 0, "Додайте хоча б одне поле для оновлення.");

            foreach (var assignment in button.Assignments)
            {
                var field = target.Fields.FirstOrDefault(x => x.Id == assignment.FieldId);
                if (field is null || field.Type is "duration" or "taskDuration")
                    throw new WorkspaceException($"Перевірте поле призначення кнопки «{button.Name}».");

                var valid = assignment.Source switch
                {
                    "fixed" when Blank(assignment.Value) => !field.Required,
                    "fixed" => ValidValue(field, assignment.Value!.Value, records),
                    "current" => field.Type is "relation" or "multiRelation" && field.TargetEntityId == id,
                    "now" => field.Type == "dateTime",
                    "today" => field.Type == "date",
                    _ => false
                };
                Require(valid, $"Перевірте значення поля «{field.Name}» для кнопки «{button.Name}».");
            }
        }
    }

    private static void ValidateFilters(FilterDefinition[]? filters, Dictionary<string, FieldDefinition> fields,
        IReadOnlyDictionary<string, RecordDto> records)
    {
        foreach (var filter in filters ?? [])
        {
            if (filter?.FieldId is not { } fieldId || !fields.TryGetValue(fieldId, out var field))
                throw new WorkspaceException("Виберіть поле для фільтра.");

            var op = filter.Operator;
            if (op is "empty" or "notEmpty") continue;
            if (op == "today" && field.Type is "date" or "dateTime") continue;

            var effectiveField = field.Type switch
            {
                "duration" or "taskDuration" => field with { Type = "number" },
                "multiRelation" => field with { Type = "relation" },
                _ => field
            };

            var validOperator = field.Type == "multiRelation" ? op == "includes"
                : op is "eq" or "neq" ||
                  (op == "contains" && field.Type is "text" or "longText" or "url") ||
                  (op is "gt" or "lt" && field.Type is "number" or "duration" or "taskDuration" or "date" or "dateTime");

            if (op == "contains")
                Require(!Blank(filter.Value) && filter.Value!.Value.ValueKind == JsonValueKind.String,
                    $"Вкажіть текст для фільтра «{field.Name}».");
            else
                Require(validOperator && !Blank(filter.Value) && ValidValue(effectiveField, filter.Value!.Value, records),
                    $"Перевірте умову фільтра для поля «{field.Name}».");
            Require(validOperator, $"Оператор фільтра недоступний для поля «{field.Name}».");
        }
    }

    public const int MaxStats = 12;
    private const int MaxExpression = 500;
    public const int MaxNonWorkingDays = 400;
    private static readonly string[] StatAggregations = ["count", "sum", "avg", "min", "max", "distinct"];
    private static readonly string[] StatWindows = ["all", "today", "week", "month", "year"];
    private static readonly string[] StatBuckets = ["day", "week", "month"];
    private static bool Numeric(string type) => type is "number" or "duration" or "taskDuration";
    private static bool Dated(string type) => type is "date" or "dateTime";

    private static void ValidateStats(ViewDefinition view, Dictionary<string, FieldDefinition> fields,
        IReadOnlyDictionary<string, RecordDto> records)
    {
        if (view.Stats is not { } stats) return;
        Require(stats.Length <= MaxStats, $"У поданні «{view.Name}» може бути не більше {MaxStats} показників статистики.");
        Unique(stats, x => x.Id, $"Ідентифікатори показників статистики подання «{view.Name}» мають бути унікальними.");
        foreach (var stat in stats)
        {
            var name = stat.Title;
            Require(Named(name), $"Вкажіть назву показника статистики в поданні «{view.Name}».");
            if (stat.Expression is not null)
            {
                // Граматика виразів розбирається лише на клієнті; сервер перевіряє форму запису, а не зміст.
                Require(!string.IsNullOrWhiteSpace(stat.Expression) && stat.Expression.Length <= MaxExpression,
                    $"Вираз показника «{name}» має бути непорожнім і не довшим за {MaxExpression} символів.");
                Require(stat.Format is null or "number" or "duration" or "hours", $"Виберіть дійсний формат для показника «{name}».");
                Require(stat.Aggregation is null && stat.FieldId is null && stat.DateFieldId is null && stat.Per is null &&
                    stat.Filters is null or { Length: 0 } && stat.Scope == "view" && stat.Window == "all",
                    $"Показник-вираз «{name}» не може мати функції, поля, умов чи періоду.");
                continue;
            }
            Require(stat.Aggregation is not null && StatAggregations.Contains(stat.Aggregation), $"Виберіть дійсну функцію для показника «{name}».");
            Require(stat.Scope is "view" or "entity", $"Виберіть дійсні записи для показника «{name}».");
            Require(StatWindows.Contains(stat.Window), $"Виберіть дійсний період для показника «{name}».");
            Require(stat.Per is null || StatBuckets.Contains(stat.Per), $"Виберіть дійсну одиницю усереднення для показника «{name}».");
            Require(stat.Format is null or "number" or "duration", $"Виберіть дійсний формат для показника «{name}».");

            FieldDefinition? field = null;
            if (stat.Aggregation == "count")
                Require(stat.FieldId is null, $"Функція «Кількість» для показника «{name}» не потребує поля.");
            else
            {
                Require(stat.FieldId is not null && fields.TryGetValue(stat.FieldId, out field),
                    $"Виберіть поле для показника «{name}».");
                var fits = stat.Aggregation switch
                {
                    "sum" or "avg" => Numeric(field!.Type),
                    "min" or "max" => Numeric(field!.Type) || Dated(field.Type),
                    _ => true
                };
                Require(fits, $"Функція не підходить для поля «{field!.Name}» у показнику «{name}».");
            }

            if (stat.Format == "duration")
                Require(field is not null && Numeric(field.Type) && stat.Aggregation != "distinct",
                    $"Формат «Тривалість» у показнику «{name}» доступний лише для числових значень.");
            Require(stat.Per is null || stat.Aggregation is "count" or "sum",
                $"Усереднення за період у показнику «{name}» доступне лише для кількості та суми.");

            var needsDate = stat.Window != "all" || stat.Per is not null;
            Require(stat.DateFieldId is null || (fields.TryGetValue(stat.DateFieldId, out var date) && Dated(date.Type)),
                $"Для показника «{name}» виберіть поле дати або дати й часу.");
            Require(!needsDate || stat.DateFieldId is not null, $"Для періоду в показнику «{name}» виберіть поле дати.");
            ValidateFilters(stat.Filters, fields, records);
        }
    }

    public static void ValidateNonWorkingDays(string[]? days)
    {
        if (days is null) return;
        Require(days.Length <= MaxNonWorkingDays, $"Неробочих днів може бути не більше {MaxNonWorkingDays}.");
        Require(days.All(day => day is { Length: 10 } && DateOnly.TryParseExact(day, "yyyy-MM-dd",
            System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out _)),
            "Неробочі дні мають бути датами у форматі РРРР-ММ-ДД.");
        Require(days.Distinct().Count() == days.Length, "Неробочі дні не повинні повторюватися.");
    }

    internal static bool IsTimeZone(string? id) =>
        id is { Length: > 0 and <= 128 } && (id == "UTC" || id.Contains('/')) &&
        TimeZoneInfo.TryFindSystemTimeZoneById(id, out _);

    public static bool Blank(JsonElement? value) =>
        value is null || value.Value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined ||
        (value.Value.ValueKind == JsonValueKind.String && string.IsNullOrWhiteSpace(value.Value.GetString())) ||
        (value.Value.ValueKind == JsonValueKind.Array && value.Value.GetArrayLength() == 0);

    /// <summary>Запис журналу з позначкою «Передано в ITA» не можна змінити чи видалити, доки її не знято.</summary>
    public static bool Transferred(string entityId, Dictionary<string, JsonElement> values) =>
        entityId == "journal" && values.GetValueOrDefault("transferred").ValueKind == JsonValueKind.True;

    /// <summary>Поля з різними значеннями. Відсутнє, порожнє й знятий прапорець означають те саме.</summary>
    public static IEnumerable<string> ChangedFields(Dictionary<string, JsonElement> before, Dictionary<string, JsonElement> after)
    {
        return before.Keys.Union(after.Keys).Where(key =>
        {
            var (old, value) = (before.GetValueOrDefault(key), after.GetValueOrDefault(key));
            return Empty(old) ? !Empty(value) : Empty(value) || !JsonElement.DeepEquals(old, value);
        });
        static bool Empty(JsonElement value) => Blank(value) || value.ValueKind == JsonValueKind.False;
    }

    private static bool ValidValue(FieldDefinition field, JsonElement value, IReadOnlyDictionary<string, RecordDto> records)
    {
        var isText = value.ValueKind == JsonValueKind.String;
        string? text = isText ? value.GetString() : null;
        bool Relation(JsonElement item) => item.ValueKind == JsonValueKind.String &&
            records.TryGetValue(item.GetString()!, out var row) && row.EntityId == field.TargetEntityId;

        return field.Type switch
        {
            "text" or "longText" => isText && text!.Length <= 100_000,
            "select" => isText && field.Options!.Contains(text),
            "number" => value.ValueKind == JsonValueKind.Number && value.TryGetDouble(out var number) && double.IsFinite(number),
            "boolean" => value.ValueKind is JsonValueKind.True or JsonValueKind.False,
            "date" => DateOnly.TryParseExact(text, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _),
            "dateTime" => ParseDateTime(text, out _),
            "relation" => Relation(value),
            "multiRelation" => value.ValueKind == JsonValueKind.Array && value.EnumerateArray().All(Relation) &&
                value.EnumerateArray().Select(item => item.GetString()).Distinct().Count() == value.GetArrayLength(),
            "url" => Uri.TryCreate(text, UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https" &&
                !string.IsNullOrEmpty(uri.Host),
            _ => false
        };
    }

    private static bool ParseDateTime(string? text, out DateTime date) =>
        DateTime.TryParseExact(text, "yyyy-MM-dd'T'HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out date);

    public const int MaxCascade = 5000;

    public static bool IsRelation(FieldDefinition field) => field.Type is "relation" or "multiRelation";

    public static IEnumerable<string> RelationIds(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.String => [value.GetString()!],
        JsonValueKind.Array => value.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()!),
        _ => []
    };

    // Target record id -> records whose relation or multiRelation fields point to it (self-references excluded).
    public static ILookup<string, RecordDto> ReferenceIndex(IEnumerable<RecordDto> records,
        IReadOnlyDictionary<string, EntityDefinition> definitions) =>
        records.SelectMany(record => definitions[record.EntityId].Fields.Where(IsRelation)
                .SelectMany(field => record.Values.TryGetValue(field.Id, out var value) ? RelationIds(value) : [])
                .Where(target => target != record.Id).Distinct().Select(target => (target, record)))
            .ToLookup(x => x.target, x => x.record);

    // The record plus everything that transitively points to it; the walk is cycle-safe.
    public static Dictionary<string, RecordDto> CascadeSet(string id, ILookup<string, RecordDto> index)
    {
        var found = new Dictionary<string, RecordDto>();
        var queue = new Queue<string>([id]);
        while (queue.TryDequeue(out var current))
            foreach (var record in index[current].Where(x => x.Id != id && found.TryAdd(x.Id, x)))
                queue.Enqueue(record.Id);
        return found;
    }

    public static Dictionary<string, JsonElement> ValidateValues(EntityDefinition definition,
        Dictionary<string, JsonElement> values, IReadOnlyDictionary<string, RecordDto> records)
    {
        var known = definition.Fields.Where(field => field.Type is not ("duration" or "taskDuration")).Select(field => field.Id).ToHashSet();
        Require(values.Keys.All(known.Contains), "Запис містить невідоме або обчислюване поле.");
        var normalized = new Dictionary<string, JsonElement>();
        foreach (var field in definition.Fields)
        {
            if (field.Type == "taskDuration")
                Require(!field.Required, $"Поле «{field.Name}» обчислюється автоматично.");
            if (field.Type is "duration" or "taskDuration") continue;
            var value = values.GetValueOrDefault(field.Id);
            if (field.Type == "boolean" && Blank(value)) value = WorkspaceJson.Element(false);
            if (Blank(value))
            {
                Require(!field.Required, $"Заповніть поле «{field.Name}».");
                continue;
            }
            Require(ValidValue(field, value, records), $"Перевірте значення поля «{field.Name}».");
            normalized[field.Id] = value;
        }

        foreach (var field in definition.Fields.Where(x => x.Type == "duration"))
        {
            if (!normalized.TryGetValue(field.StartFieldId!, out var start) ||
                !normalized.TryGetValue(field.EndFieldId!, out var end)) continue;
            ParseDateTime(start.GetString(), out var startTime);
            ParseDateTime(end.GetString(), out var endTime);
            Require(endTime >= startTime, $"Для поля «{field.Name}» кінець має бути не раніше за початок.");
        }
        return normalized;
    }
}
