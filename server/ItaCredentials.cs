namespace ItaWorkHours;

internal sealed class ItaCredentials(string? login, string? password)
{
    public string? Login { get; } = login;
    public string? Password { get; } = password;
    public bool Configured => !string.IsNullOrWhiteSpace(Login) && !string.IsNullOrWhiteSpace(Password);

    public static ItaCredentials Load(string path)
    {
        var values = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (File.Exists(path))
        {
            foreach (var line in File.ReadLines(path))
            {
                var separator = line.IndexOf('=');
                if (separator < 0) continue;
                var key = line[..separator].Trim();
                if (key.StartsWith("export ", StringComparison.Ordinal)) key = key[7..].TrimStart();
                if (!key.Equals("ITA_LOGIN", StringComparison.OrdinalIgnoreCase) &&
                    !key.Equals("ITA_PASSWORD", StringComparison.OrdinalIgnoreCase)) continue;
                var value = line[(separator + 1)..].Trim();
                if (value.Length >= 2 && value[0] is '\'' or '"' && value[^1] == value[0])
                    value = value[1..^1];
                values[key] = value;
            }
        }
        string? Read(string key)
        {
            var environmentValue = Environment.GetEnvironmentVariable(key);
            return string.IsNullOrWhiteSpace(environmentValue) ? values.GetValueOrDefault(key) : environmentValue;
        }
        return new ItaCredentials(Read("ITA_LOGIN"), Read("ITA_PASSWORD"));
    }
}
