using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace ItaWorkHours.Migrations;

[DbContext(typeof(WorkspaceDb))]
[Migration("20261130120000_OptionalWorkDetails")]
public sealed class OptionalWorkDetails : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            UPDATE "Entities"
            SET "Definition" = json_set("Definition", '$.fields', (
                    SELECT json_group_array(json(CASE
                        WHEN json_extract(field.value, '$.id') IN ('text', 'start', 'end')
                        THEN json_set(field.value, '$.required', json('false'))
                        ELSE field.value
                    END) ORDER BY field.key)
                    FROM json_each("Entities"."Definition", '$.fields') AS field
                )),
                "Version" = "Version" + 1
            WHERE "Id" = 'journal' AND EXISTS (
                SELECT 1 FROM json_each("Entities"."Definition", '$.fields') AS field
                WHERE json_extract(field.value, '$.id') IN ('text', 'start', 'end')
                    AND json_extract(field.value, '$.required') = 1
            );
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder) =>
        throw new NotSupportedException("Downgrading could make existing journal entries invalid.");
}
