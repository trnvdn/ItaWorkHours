using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace ItaWorkHours.Migrations;

[DbContext(typeof(WorkspaceDb))]
[Migration("20261230150000_RenameGeneratedField")]
public sealed class RenameGeneratedField : Migration
{
    // Назву, яку користувач змінив сам, не чіпаємо.
    protected override void Up(MigrationBuilder migrationBuilder) => Rename(migrationBuilder, "Автогенерація", "Внесено через MCP");

    protected override void Down(MigrationBuilder migrationBuilder) => Rename(migrationBuilder, "Внесено через MCP", "Автогенерація");

    private static void Rename(MigrationBuilder migrationBuilder, string from, string to) => migrationBuilder.Sql($"""
        UPDATE "Entities"
        SET "Definition" = json_set("Definition", (
                SELECT field.fullkey || '.name'
                FROM json_each("Entities"."Definition", '$.fields') AS field
                WHERE json_extract(field.value, '$.id') = 'generated' AND json_extract(field.value, '$.name') = '{from}'
            ), '{to}'),
            "Version" = "Version" + 1
        WHERE "Id" = 'journal'
            AND EXISTS (
                SELECT 1
                FROM json_each("Entities"."Definition", '$.fields') AS field
                WHERE json_extract(field.value, '$.id') = 'generated' AND json_extract(field.value, '$.name') = '{from}'
            );
        """);
}
