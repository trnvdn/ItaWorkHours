using System.Net;
using System.Security.Cryptography;
using System.Text.Json;

namespace ItaWorkHours;

internal sealed record ItaCredentialInput(string? Login, string? Password);

internal sealed class ItaCredentialStore(string envFile, string path)
{
    private readonly object gate = new();

    public ItaCredentials Load() => Execute(() => File.Exists(path) ? ReadSaved() : ItaCredentials.Load(envFile));

    public object Status() => Execute(StatusCore);

    public object Save(ItaCredentialInput input) => Execute(() =>
    {
        var login = input.Login?.Trim();
        var password = input.Password;
        if (string.IsNullOrWhiteSpace(login) || login.Length > 512 ||
            string.IsNullOrWhiteSpace(password) || password.Length > 2048)
            throw new WorkspaceException("Введіть логін і пароль ITA.");
        if (!OperatingSystem.IsWindows())
            throw new WorkspaceException("Захищене збереження облікових даних доступне у Windows.", 501);

        var bytes = JsonSerializer.SerializeToUtf8Bytes(new ItaCredentialInput(login, password));
        var temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllBytes(temporary, ProtectedData.Protect(bytes, null, DataProtectionScope.CurrentUser));
            File.Move(temporary, path, overwrite: true);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(bytes);
            File.Delete(temporary);
        }
        return StatusCore();
    });

    public object Remove() => Execute(() =>
    {
        File.Delete(path);
        return StatusCore();
    });

    private object StatusCore() => new
    {
        source = File.Exists(path) ? "saved" : ItaCredentials.Load(envFile).Configured ? "environment" : "none",
        canSave = OperatingSystem.IsWindows()
    };

    private ItaCredentials ReadSaved()
    {
        if (!OperatingSystem.IsWindows()) throw new CryptographicException();
        var bytes = ProtectedData.Unprotect(File.ReadAllBytes(path), null, DataProtectionScope.CurrentUser);
        try
        {
            var values = JsonSerializer.Deserialize<ItaCredentialInput>(bytes);
            return new ItaCredentials(values?.Login, values?.Password);
        }
        finally { CryptographicOperations.ZeroMemory(bytes); }
    }

    private T Execute<T>(Func<T> operation)
    {
        lock (gate)
        {
            try { return operation(); }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or CryptographicException or JsonException)
            {
                throw new WorkspaceException("Не вдалося отримати доступ до налаштувань ITA. Введіть облікові дані повторно.", 503);
            }
        }
    }
}

internal static class ItaSettings
{
    public static void MapItaSettings(this WebApplication app)
    {
        var settings = app.MapGroup("/api/ita/settings").RequireLocalRequest();
        settings.MapGet("", (ItaCredentialStore store) => Results.Ok(store.Status()));
        settings.MapPut("", (ItaCredentialInput input, ItaCredentialStore store) => Results.Ok(store.Save(input)));
        settings.MapDelete("", (ItaCredentialStore store) => Results.Ok(store.Remove()));
    }

    /// <summary>Пускає лише запити з цього комп’ютера й не з чужих сайтів, бо вони діють від імені користувача ITA.</summary>
    public static RouteGroupBuilder RequireLocalRequest(this RouteGroupBuilder group)
    {
        group.AddEndpointFilter(async (context, next) =>
        {
            var http = context.HttpContext;
            var request = http.Request;
            http.Response.Headers.CacheControl = "no-store";
            if (http.Connection.RemoteIpAddress is not { } address || !IPAddress.IsLoopback(address) ||
                request.Headers["Sec-Fetch-Site"].ToString() is "cross-site" or "same-site" ||
                (!HttpMethods.IsGet(request.Method) && request.Headers["X-Ita-Settings"] != "1"))
                return Results.StatusCode(403);
            try { return await next(context); }
            catch (WorkspaceException error) { return Results.Problem(detail: error.Message, statusCode: error.Status); }
        });
        return group;
    }
}
