using ItaWorkHours;

var builder = WebApplication.CreateBuilder(args);
if (builder.Configuration["urls"] is null)
    builder.WebHost.UseUrls("http://localhost:5173");

await using var app = WorkspaceHost.Build(builder);
await WorkspaceHost.Initialize(app);
await app.RunAsync();
