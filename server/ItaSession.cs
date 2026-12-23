using System.Net;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace ItaWorkHours;

internal sealed class ItaLogin(ItaCredentials credentials, string ticket, string userName)
{
    public string Ticket { get; } = ticket;
    public string UserName { get; } = userName;
    public bool Matches(ItaCredentials current) =>
        string.Equals(current.Login, credentials.Login, StringComparison.Ordinal) &&
        string.Equals(current.Password, credentials.Password, StringComparison.Ordinal);
}

/// <summary>Сеанс одного сервера ITA. Ticket живе лише в пам’яті й скидається після зміни облікових даних.</summary>
internal sealed class ItaSession(Func<ItaCredentials> loadCredentials) : IDisposable
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        NumberHandling = JsonNumberHandling.AllowReadingFromString
    };
    private readonly SemaphoreSlim loginLock = new(1, 1);
    private ItaLogin? session;

    public ItaCredentials Credentials()
    {
        var credentials = loadCredentials();
        return credentials.Configured ? credentials
            : throw new WorkspaceException("Вкажіть логін і пароль у Налаштуваннях → Інтеграція ITA та повторіть.", 503);
    }

    public ItaLogin? Cached(ItaCredentials credentials) =>
        Volatile.Read(ref session) is { } saved && saved.Matches(credentials) ? saved : null;

    public async Task<ItaLogin> Login(HttpClient client, ItaCredentials credentials, ItaLogin? expired,
        CancellationToken cancellationToken)
    {
        await loginLock.WaitAsync(cancellationToken);
        try
        {
            if (session is { } saved && saved.Matches(credentials) && saved != expired) return saved;
            Volatile.Write(ref session, null);
            using var response = await client.PostAsJsonAsync("login",
                new { login = credentials.Login, password = credentials.Password }, cancellationToken);
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                throw LoginFailed();
            if (!response.IsSuccessStatusCode) throw UnexpectedResponse();
            var login = await response.Content.ReadFromJsonAsync<LoginResponse>(Json, cancellationToken);
            if (login is null) throw UnexpectedResponse();
            if (!login.Success) throw LoginFailed();
            if (string.IsNullOrWhiteSpace(login.Ticket)) throw UnexpectedResponse();
            var userName = login.UserName.ValueKind == JsonValueKind.String ? login.UserName.GetString()!.Trim() : "";
            var authenticated = new ItaLogin(credentials, login.Ticket, userName);
            Volatile.Write(ref session, authenticated);
            return authenticated;
        }
        finally
        {
            loginLock.Release();
        }
    }

    private static WorkspaceException LoginFailed() =>
        new("ITA відхилила вхід. Перевірте логін і пароль у Налаштуваннях → Інтеграція ITA та повторіть.", 502);
    internal static WorkspaceException UnexpectedResponse() => new("ITA повернула неочікувану відповідь.", 502);
    public void Dispose() => loginLock.Dispose();

    private sealed record LoginResponse(bool Success, string? Ticket, JsonElement UserName);
}
