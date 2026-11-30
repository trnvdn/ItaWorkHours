using System.Net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Web.WebView2.Core;

namespace ItaWorkHours.Desktop;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        if (args.Length >= 3 && args[0] == "--apply-desktop-update")
        {
            DesktopUpdate.Apply(args);
            return;
        }
        const string cleanupPrefix = "--cleanup-desktop-update=";
        foreach (var argument in args.Where(arg => arg.StartsWith(cleanupPrefix, StringComparison.Ordinal)))
            DesktopUpdate.CleanHelper(argument[cleanupPrefix.Length..]);
        args = args.Where(arg => !arg.StartsWith(cleanupPrefix, StringComparison.Ordinal)).ToArray();
        WebApplication? host = null;
        try
        {
            if (string.IsNullOrEmpty(CoreWebView2Environment.GetAvailableBrowserVersionString()))
                throw new WebView2RuntimeNotFoundException();

            var userFolder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ITA WorkHours");
            var project = FindProject();
            var database = project is null ? Path.Combine(userFolder, "workhours.sqlite")
                : Path.Combine(project, "server", "data", "workhours.sqlite");
            var envFile = Path.Combine(project ?? userFolder, ".env");
            var assets = new EmbeddedFileProvider(typeof(Program).Assembly, typeof(Program).Namespace + ".wwwroot");
            if (!assets.GetFileInfo("index.html").Exists)
                throw new InvalidOperationException("У збірці відсутні файли інтерфейсу.");

            var builder = WebApplication.CreateBuilder(new WebApplicationOptions
            {
                Args = args, ContentRootPath = AppContext.BaseDirectory,
                ApplicationName = typeof(WorkspaceHost).Assembly.GetName().Name,
                EnvironmentName = Environments.Production
            });
            builder.Configuration["AllowedHosts"] = "127.0.0.1";
            builder.Logging.ClearProviders();
            builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, 0));
            host = WorkspaceHost.Build(builder, database, envFile, assets);
            WorkspaceHost.Initialize(host).GetAwaiter().GetResult();
            host.StartAsync().GetAwaiter().GetResult();

            using var window = new WorkspaceWindow(new Uri(host.Urls.Single()), Path.Combine(userFolder, "WebView2"));
            Application.Run(window);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            MessageBox.Show("Для запуску встановіть Microsoft Edge WebView2 Runtime.",
                "ITA WorkHours", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        catch (Exception error)
        {
            MessageBox.Show("Не вдалося запустити ITA WorkHours.\n\n" + error.Message,
                "ITA WorkHours", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally
        {
            if (host is not null)
            {
                Task.Run(async () =>
                {
                    await using (host) await host.StopAsync(TimeSpan.FromSeconds(3));
                }).GetAwaiter().GetResult();
            }
        }
    }

    private static string? FindProject()
    {
        for (var folder = new DirectoryInfo(AppContext.BaseDirectory); folder is not null; folder = folder.Parent)
        {
            if (File.Exists(Path.Combine(folder.FullName, "ItaWorkHours.slnx")) &&
                File.Exists(Path.Combine(folder.FullName, "server", "ItaWorkHours.csproj")))
                return folder.FullName;
        }

        return null;
    }
}
