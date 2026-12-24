using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ItaWorkHours.Migrations
{
    /// <inheritdoc />
    public partial class AddPluTransfers : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "PluTransfers",
                columns: table => new
                {
                    Id = table.Column<string>(type: "TEXT", nullable: false),
                    BatchId = table.Column<string>(type: "TEXT", nullable: false),
                    RecordId = table.Column<string>(type: "TEXT", nullable: false),
                    Account = table.Column<string>(type: "TEXT", nullable: false),
                    State = table.Column<string>(type: "TEXT", nullable: false),
                    Draft = table.Column<string>(type: "TEXT", nullable: true),
                    KnownIds = table.Column<string>(type: "TEXT", nullable: true),
                    PluId = table.Column<long>(type: "INTEGER", nullable: true),
                    Message = table.Column<string>(type: "TEXT", nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "TEXT", nullable: false),
                    CheckedAt = table.Column<DateTime>(type: "TEXT", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PluTransfers", x => x.Id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_PluTransfers_CreatedAt",
                table: "PluTransfers",
                column: "CreatedAt");

            migrationBuilder.CreateIndex(
                name: "IX_PluTransfers_PluId",
                table: "PluTransfers",
                column: "PluId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_PluTransfers_RecordId",
                table: "PluTransfers",
                column: "RecordId",
                unique: true,
                filter: "\"State\" IN ('sending', 'created', 'unverified', 'unknown')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            throw new NotSupportedException("Downgrading would lose the links that prevent duplicate PLU entries.");
        }
    }
}
