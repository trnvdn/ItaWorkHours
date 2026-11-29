using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ItaWorkHours.Migrations
{
    /// <inheritdoc />
    public partial class AddEntryFromA : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                UPDATE "Entities"
                SET "Definition" = json_insert("Definition", '$.fields[#]',
                    json_object('id', 'entryFromA', 'name', 'Запис з А', 'type', 'boolean')),
                    "Version" = "Version" + 1
                WHERE "Id" = 'journal'
                    AND NOT EXISTS (
                        SELECT 1
                        FROM json_each("Entities"."Definition", '$.fields') AS field
                        WHERE json_extract(field.value, '$.id') = 'entryFromA'
                            OR json_extract(field.value, '$.name') = 'Запис з А'
                    );
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            throw new NotSupportedException("Downgrading could remove the field or values added to the journal.");
        }
    }
}
