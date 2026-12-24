using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.FileProviders;

namespace ItaWorkHours;

public static class WorkspaceHost
{
    public static WebApplication Build(WebApplicationBuilder builder, string? defaultDatabaseFile = null,
        string? envFile = null, IFileProvider? assets = null)
    {
        defaultDatabaseFile ??= Path.Combine(builder.Environment.ContentRootPath, "data", "workhours.sqlite");
        envFile ??= Path.GetFullPath(Path.Combine(builder.Environment.ContentRootPath, "..", ".env"));
        var databaseFile = Path.GetFullPath(builder.Configuration["DatabaseFile"] ?? defaultDatabaseFile);
        Directory.CreateDirectory(Path.GetDirectoryName(databaseFile)!);
        var connection = new SqliteConnectionStringBuilder { DataSource = databaseFile }.ToString();
        builder.Services.AddDbContext<WorkspaceDb>(options => options.UseSqlite(connection));
        builder.Services.AddSingleton(_ => new WorkspaceChanges(databaseFile));
        var credentials = new ItaCredentialStore(envFile, Path.Combine(Path.GetDirectoryName(databaseFile)!, "ita-credentials.bin"));
        builder.Services.AddSingleton(credentials);
        builder.Services.AddSingleton<Func<ItaCredentials>>(_ => credentials.Load);
        builder.Services.AddItaClient("ITA", "https://m2.it.ua/ws/api/");
        builder.Services.AddItaClient(PluClient.ClientName, "https://webclient.it-enterprise.com/ws/api/");
        builder.Services.AddSingleton<ItaClient>();
        builder.Services.AddSingleton<PluClient>();
        builder.Services.AddSingleton<PluTransferGate>();
        builder.Services.AddScoped<PluTransfers>();

        var app = builder.Build();
        if (assets is null)
        {
            app.UseDefaultFiles();
            app.UseStaticFiles();
        }
        else
        {
            app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = assets });
            app.UseStaticFiles(new StaticFileOptions { FileProvider = assets });
        }

        app.MapWorkspace();
        app.MapGet("/api/workspace/changes", (HttpContext http, WorkspaceChanges changes, IHostApplicationLifetime lifetime) =>
            changes.Stream(http, lifetime));
        app.MapIta();
        app.MapItaSettings();
        app.MapPlu();
        app.MapFallback("/api/{**path}", () => Results.NotFound());
        if (assets is null) app.MapFallbackToFile("index.html");
        else app.MapFallbackToFile("index.html", new StaticFileOptions { FileProvider = assets });
        return app;
    }

    private static void AddItaClient(this IServiceCollection services, string name, string address) =>
        services.AddHttpClient(name, client =>
        {
            client.BaseAddress = new Uri(address);
            client.Timeout = TimeSpan.FromSeconds(60);
            client.MaxResponseContentBufferSize = 32 * 1024 * 1024;
            client.DefaultRequestHeaders.Accept.ParseAdd("application/json");
        }).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false })
            .RemoveAllLoggers();

    public static async Task Initialize(WebApplication app)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<WorkspaceDb>();
        await db.Database.MigrateAsync();
        await WorkspaceSeed.Initialize(db);
    }
}
