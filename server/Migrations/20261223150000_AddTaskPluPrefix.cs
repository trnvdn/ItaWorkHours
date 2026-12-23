using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace ItaWorkHours.Migrations;

[DbContext(typeof(WorkspaceDb))]
[Migration("20261223150000_AddTaskPluPrefix")]
public sealed class AddTaskPluPrefix : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            UPDATE "Entities"
            SET "Definition" = json_insert("Definition", '$.fields[#]',
                    json_object('id', 'pluPrefix', 'name', 'Префікс для PLU', 'type', 'text')),
                "Version" = "Version" + 1
            WHERE "Id" = 'tasks'
                AND NOT EXISTS (
                    SELECT 1
                    FROM json_each("Entities"."Definition", '$.fields') AS field
                    WHERE json_extract(field.value, '$.id') = 'pluPrefix'
                        OR json_extract(field.value, '$.name') = 'Префікс для PLU'
                );
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder) =>
        throw new NotSupportedException("Downgrading could remove the field or values added to the tasks.");
}
