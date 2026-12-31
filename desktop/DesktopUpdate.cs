using System.ComponentModel;
using System.Diagnostics;
using System.IO.Compression;
using System.Net.Http;
using System.Security.Cryptography;

namespace ItaWorkHours.Desktop;

internal static class DesktopUpdate
{
    private const long MaxPackageBytes = 256L * 1024 * 1024;
    private const string HelperName = "updater.exe";
    private const string TempPrefix = "ita-workhours-update-";

    internal static async Task Prepare(UpdateResult release, CancellationToken cancellationToken)
    {
        var destination = Environment.ProcessPath ?? throw new IOException("Executable path unavailable.");
        var stage = destination + ".update-" + Guid.NewGuid().ToString("N");
        var folder = Directory.CreateTempSubdirectory(TempPrefix).FullName;
        var archivePath = Path.Combine(folder, "release.zip");
        var helper = Path.Combine(folder, HelperName);
        var handedOff = false;
        try
        {
            using var http = new HttpClient { MaxResponseContentBufferSize = MaxPackageBytes, Timeout = TimeSpan.FromMinutes(3) };
            var zip = await http.GetByteArrayAsync(release.Download!, cancellationToken);
            if (!Convert.ToHexString(SHA256.HashData(zip)).Equals(release.Sha256, StringComparison.OrdinalIgnoreCase))
                throw new IOException("Release checksum mismatch.");
            await File.WriteAllBytesAsync(archivePath, zip, cancellationToken);
            using (var archive = ZipFile.OpenRead(archivePath))
            {
                if (archive.Entries.Count != 1 || archive.Entries[0] is not { FullName: "ITA WorkHours.exe", Length: > 0 and <= MaxPackageBytes } executable)
                    throw new IOException("Unexpected release archive contents.");
                executable.ExtractToFile(stage);
            }
            File.Delete(archivePath);
            var version = FileVersionInfo.GetVersionInfo(stage);
            if (new Version(version.FileMajorPart, version.FileMinorPart, version.FileBuildPart) != release.Version)
                throw new IOException("Release executable version mismatch.");
            File.Copy(destination, helper);
            var start = new ProcessStartInfo(helper) { UseShellExecute = false, WorkingDirectory = Environment.CurrentDirectory };
            foreach (var argument in new[] { "--apply-desktop-update", Environment.ProcessId.ToString(), destination, stage })
                start.ArgumentList.Add(argument);
            foreach (var argument in Environment.GetCommandLineArgs().Skip(1)) start.ArgumentList.Add(argument);
            cancellationToken.ThrowIfCancellationRequested();
            using var child = Process.Start(start) ?? throw new IOException("Could not start update helper.");
            handedOff = true;
        }
        finally
        {
            if (!handedOff)
            {
                TryDelete(stage);
                TryDelete(archivePath);
                TryDelete(helper);
                TryRemoveFolder(folder);
            }
        }
    }

    internal static void Apply(string[] args)
    {
        try
        {
            if (args.Length < 4 || !int.TryParse(args[1], out var parentId))
                throw new IOException("Invalid update arguments.");
            var destination = args[2];
            var stage = args[3];
            if (!Path.IsPathFullyQualified(destination) ||
                !stage.StartsWith(destination + ".update-", StringComparison.OrdinalIgnoreCase) ||
                !Guid.TryParseExact(stage[(destination.Length + 8)..], "N", out _))
                throw new IOException("Invalid update destination.");
            Process? parent = null;
            try { parent = Process.GetProcessById(parentId); } catch (ArgumentException) { }
            using (parent)
            {
                if (parent is not null && !parent.WaitForExit(30_000)) throw new IOException("The app is still running.");
            }

            var backup = stage + ".bak";
            File.Replace(stage, destination, backup);
            try
            {
                var start = new ProcessStartInfo(destination) { UseShellExecute = false, WorkingDirectory = Environment.CurrentDirectory };
                start.ArgumentList.Add("--cleanup-desktop-update=" + Environment.ProcessPath);
                foreach (var argument in args.Skip(4).Where(arg => !arg.StartsWith("--cleanup-desktop-update=")))
                    start.ArgumentList.Add(argument);
                using var child = Process.Start(start) ?? throw new IOException("Could not restart the app.");
            }
            catch
            {
                File.Replace(backup, destination, null);
                throw;
            }
            TryDelete(backup);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or Win32Exception or InvalidOperationException)
        {
            MessageBox.Show("Не вдалося встановити оновлення. Закрийте інші вікна ITA WorkHours і запустіть застосунок знову.",
                "ITA WorkHours", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    // Попередню версію не видалити одразу, якщо з неї ще працює MCP-конектор. Прибираємо її під час наступних запусків.
    internal static void CleanBackups(string executable)
    {
        foreach (var backup in Directory.GetFiles(Path.GetDirectoryName(executable)!, Path.GetFileName(executable) + ".update-*.bak"))
            TryDelete(backup);
    }

    internal static void CleanHelper(string path)
    {
        var folder = Path.GetDirectoryName(path);
        if (folder is null || Path.GetFileName(path) != HelperName ||
            Path.GetDirectoryName(folder)?.Equals(Path.TrimEndingDirectorySeparator(Path.GetTempPath()), StringComparison.OrdinalIgnoreCase) != true ||
            !Path.GetFileName(folder).StartsWith(TempPrefix, StringComparison.Ordinal)) return;
        _ = Task.Run(async () =>
        {
            for (var attempt = 0; attempt < 12; attempt++)
            {
                TryDelete(path);
                if (!File.Exists(path)) { TryRemoveFolder(folder); return; }
                await Task.Delay(250);
            }
        });
    }

    private static void TryDelete(string path)
    {
        try { File.Delete(path); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }

    private static void TryRemoveFolder(string path)
    {
        try { Directory.Delete(path); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }
}
