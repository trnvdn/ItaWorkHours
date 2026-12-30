using Microsoft.EntityFrameworkCore;

namespace ItaWorkHours;

internal static class WorkspaceSeed
{
    public static async Task Initialize(WorkspaceDb db)
    {
        await using var transaction = await db.Database.BeginTransactionAsync();
        if (await db.Preferences.AnyAsync()) return;

        var tasks = new EntityDefinition("Задачі", "Задача", "tasks", "title",
        [
            new("title", "Назва", "text"),
            new("code", "Код ITA", "text"),
            new("status", "Статус", "select", Options: ["Заплановано", "У роботі", "Готово"]),
            new("priority", "Пріоритет", "select", Options: ["Низький", "Звичайний", "Високий"]),
            new("due", "Термін", "date"),
            new("description", "Опис", "longText"),
            new("url", "Посилання", "url"),
            new("loggedDuration", "Витрачений час", "taskDuration"),
            new("pluPrefix", "Префікс для PLU", "text")
        ],
        [
            new("all", "Усі задачі", ["title", "code", "status", "priority", "due", "loggedDuration"]),
            new("active", "У роботі", ["title", "code", "priority", "due"], Filters:
                [new("status", "eq", WorkspaceJson.Element("У роботі"))])
        ],
        [
            new("log", "Додати час", "create", "journal",
                [new("task", "current"), new("start", "now")]),
            new("done", "Завершити", "update", null,
                [new("status", "fixed", WorkspaceJson.Element("Готово"))])
        ]);

        var journal = new EntityDefinition("Журнал", "Запис", "journal", "text",
        [
            new("text", "Опис роботи", "longText"),
            new("task", "Задача", "relation", true, TargetEntityId: "tasks"),
            new("start", "Початок", "dateTime"),
            new("end", "Кінець", "dateTime"),
            new("duration", "Тривалість", "duration", StartFieldId: "start", EndFieldId: "end"),
            new("transferred", "Передано в ITA", "boolean"),
            new("generated", "Внесено через MCP", "boolean"),
            new("entryFromA", "Запис з А", "boolean")
        ],
        [
            new("all", "Усі записи", ["text", "task", "start", "end", "duration", "transferred"], GroupBy: "start", SortBy: "start", Descending: true),
            new("today", "Сьогодні", ["text", "task", "start", "end", "duration"], GroupBy: "start", SortBy: "start", Descending: true,
                Filters: [new("start", "today")]),
            new("pending", "До перенесення", ["text", "task", "start", "end", "duration"], GroupBy: "start", SortBy: "start", Descending: true, Filters: [new("transferred", "eq", WorkspaceJson.Element(false))])
        ],
        [new("transfer", "Передано в ITA", "update", null,
            [new("transferred", "fixed", WorkspaceJson.Element(true))])]);

        db.Entities.AddRange(
            new EntityRow { Id = "journal", Definition = WorkspaceJson.Write(journal) },
            new EntityRow { Id = "tasks", Definition = WorkspaceJson.Write(tasks) });
        db.Preferences.Add(new PreferencesRow { Id = 1, Settings = WorkspaceJson.Write(new WorkspacePreferences()) });
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
    }
}
