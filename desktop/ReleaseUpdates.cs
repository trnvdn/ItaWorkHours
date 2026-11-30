using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json.Serialization;

namespace ItaWorkHours.Desktop;

internal sealed class ReleaseUpdates(HttpClient client)
{
    private const string Repository = "trnvdn/ItaWorkHours";
    internal static readonly Uri Releases = new($"https://github.com/{Repository}/releases");
    internal static readonly Version Current = typeof(ReleaseUpdates).Assembly.GetName().Version!;
    internal static string CurrentLabel => Current.ToString(3);

    internal async Task<UpdateResult> Check(CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, $"https://api.github.com/repos/{Repository}/releases/latest");
        request.Headers.UserAgent.ParseAdd($"ITA-WorkHours/{CurrentLabel}");
        request.Headers.Accept.ParseAdd("application/vnd.github+json");
        using var response = await client.SendAsync(request, cancellationToken);
        if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden or HttpStatusCode.NotFound)
            return new(UpdateState.AccessUnavailable);
        response.EnsureSuccessStatusCode();

        var release = await response.Content.ReadFromJsonAsync<Release>(cancellationToken: cancellationToken);
        if (release?.Tag is not { } tag || !tag.StartsWith('v') ||
            !Version.TryParse(tag.AsSpan(1), out var version) || version.Build < 0 || version.Revision != -1 ||
            tag != $"v{version.ToString(3)}")
            return new(UpdateState.UnsupportedRelease);
        if (version <= new Version(Current.Major, Current.Minor, Current.Build))
            return new(UpdateState.Current);

        var expectedArchive = $"ITA-WorkHours-{tag}-win-x64.zip";
        var package = release.Assets?.FirstOrDefault(asset => asset.Name == expectedArchive && asset.State == "uploaded");
        if (package?.Digest is not { Length: 71 } digest || !digest.StartsWith("sha256:", StringComparison.Ordinal) ||
            !digest.Skip(7).All(Uri.IsHexDigit))
            return new(UpdateState.UnsupportedRelease);

        return new(UpdateState.Available, version,
            new Uri($"{Releases.AbsoluteUri}/download/{tag}/{expectedArchive}"), digest[7..]);
    }

    private sealed record Release([property: JsonPropertyName("tag_name")] string? Tag, ReleaseAsset[]? Assets);
    private sealed record ReleaseAsset(string? Name, string? State, string? Digest);
}

internal enum UpdateState { Current, Available, AccessUnavailable, UnsupportedRelease }
internal sealed record UpdateResult(UpdateState State, Version? Version = null, Uri? Download = null, string? Sha256 = null);
