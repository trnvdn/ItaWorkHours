using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace ItaWorkHours.Migrations;

[DbContext(typeof(WorkspaceDb))]
[Migration("20261130130000_JournalTableDefaults")]
public sealed class JournalTableDefaults : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            UPDATE "Entities"
            SET "Definition" = json_set("Definition", '$.views', (
                SELECT json_group_array(json(CASE
                    WHEN json_extract(view.value, '$.id') IN ('all', 'today', 'pending')
                         AND json_extract(view.value, '$.groupBy') IS NULL
                    THEN json_set(view.value, '$.groupBy', 'start')
                    ELSE view.value END) ORDER BY view.key)
                FROM json_each("Entities"."Definition", '$.views') AS view
            )), "Version" = "Version" + 1
            WHERE "Id" = 'journal' AND EXISTS (
                SELECT 1 FROM json_each("Entities"."Definition", '$.fields')
                WHERE json_extract(value, '$.id') = 'start' AND json_extract(value, '$.type') = 'dateTime'
            );

            UPDATE "Entities"
            SET "Definition" = json_set("Definition", '$.fields', (
                SELECT json_group_array(json(CASE WHEN json_extract(field.value, '$.id') = 'title'
                    THEN json_set(field.value, '$.required', json('false')) ELSE field.value END) ORDER BY field.key)
                FROM json_each("Entities"."Definition", '$.fields') AS field
            )), "Version" = "Version" + 1
            WHERE "Id" = 'tasks' AND EXISTS (
                SELECT 1 FROM json_each("Entities"."Definition", '$.fields')
                WHERE json_extract(value, '$.id') = 'title' AND json_extract(value, '$.required') = 1
            );

            UPDATE "Entities"
            SET "Definition" = json_set(
                json_insert("Definition", '$.fields[#]',
                    json_object('id', 'loggedDuration', 'name', 'Витрачений час', 'type', 'taskDuration')),
                '$.views', (
                    SELECT json_group_array(json(CASE WHEN json_extract(view.value, '$.id') = 'all'
                        THEN json_insert(view.value, '$.columns[#]', 'loggedDuration')
                        ELSE view.value END) ORDER BY view.key)
                    FROM json_each("Entities"."Definition", '$.views') AS view
                )), "Version" = "Version" + 1
            WHERE "Id" = 'tasks' AND NOT EXISTS (
                SELECT 1 FROM json_each("Entities"."Definition", '$.fields')
                WHERE json_extract(value, '$.id') = 'loggedDuration'
            );
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder) =>
        throw new NotSupportedException("Downgrading could invalidate saved views or records.");
}
