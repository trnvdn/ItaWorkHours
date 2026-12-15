using System.Threading.Channels;
using Microsoft.EntityFrameworkCore;

namespace ItaWorkHours;

internal sealed class WorkspaceChanges : IDisposable
{
    private readonly FileSystemWatcher watcher;
    private readonly object gate = new();
    private readonly HashSet<ChannelWriter<bool>> subscribers = [];

    public WorkspaceChanges(string database)
    {
        var marker = database + ".changes";
        watcher = new FileSystemWatcher(Path.GetDirectoryName(marker)!, Path.GetFileName(marker))
        {
            NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite
        };
        watcher.Created += (_, _) => Broadcast();
        watcher.Changed += (_, _) => Broadcast();
        watcher.Error += (_, _) => Broadcast();
        watcher.EnableRaisingEvents = true;
    }

    public static void Notify(WorkspaceDb db)
    {
        var marker = db.Database.GetDbConnection().DataSource + ".changes";
        try
        {
            using (File.Open(marker, FileMode.OpenOrCreate, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete)) { }
            File.SetLastWriteTimeUtc(marker, DateTime.UtcNow);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            // The database transaction has already committed.
        }
    }

    private void Broadcast()
    {
        lock (gate)
            foreach (var subscriber in subscribers) subscriber.TryWrite(true);
    }

    public async Task Stream(HttpContext http, IHostApplicationLifetime lifetime)
    {
        using var cancellation = CancellationTokenSource.CreateLinkedTokenSource(
            http.RequestAborted, lifetime.ApplicationStopping);
        var token = cancellation.Token;
        var channel = Channel.CreateBounded<bool>(1);
        lock (gate) subscribers.Add(channel.Writer);
        try
        {
            http.Response.ContentType = "text/event-stream";
            http.Response.Headers.CacheControl = "no-store";
            await http.Response.WriteAsync(": connected\n\n", token);
            await http.Response.Body.FlushAsync(token);
            await foreach (var _ in channel.Reader.ReadAllAsync(token))
            {
                await http.Response.WriteAsync("data: changed\n\n", token);
                await http.Response.Body.FlushAsync(token);
            }
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { }
        finally { lock (gate) subscribers.Remove(channel.Writer); }
    }

    public void Dispose() => watcher.Dispose();
}
