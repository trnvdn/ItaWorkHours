using System.ComponentModel;
using System.Diagnostics;
using System.Net.Http;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace ItaWorkHours.Desktop;

internal sealed class WorkspaceWindow : Form
{
    private readonly WebView2 browser = new() { Dock = DockStyle.Fill };
    private readonly Uri origin;
    private readonly string dataFolder;
    private static readonly HttpClient updateHttp = new(new HttpClientHandler { AllowAutoRedirect = false })
    {
        Timeout = TimeSpan.FromSeconds(8)
    };
    private readonly ReleaseUpdates updates;
    private readonly CancellationTokenSource updateLifetime = new();
    private bool checkingUpdates;

    public WorkspaceWindow(Uri origin, string dataFolder)
    {
        this.origin = origin;
        this.dataFolder = dataFolder;
        updates = new ReleaseUpdates(updateHttp);
        Text = $"ITA WorkHours {ReleaseUpdates.CurrentLabel}";
        MinimumSize = new Size(760, 560);
        Size = new Size(1250, 860);
        StartPosition = FormStartPosition.CenterScreen;
        Controls.Add(browser);
        var menu = new MenuStrip();
        var help = new ToolStripMenuItem("Довідка");
        help.DropDownItems.Add("Перевірити оновлення…", null, async (_, _) => await CheckUpdates(true));
        help.DropDownItems.Add("Відкрити релізи на GitHub", null, (_, _) => OpenLink(ReleaseUpdates.Releases));
        menu.Items.Add(help);
        MainMenuStrip = menu;
        Controls.Add(menu);
        Shown += LoadWorkspace;
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        updateLifetime.Cancel();
        updateLifetime.Dispose();
        base.OnFormClosed(e);
    }

    private async void LoadWorkspace(object? sender, EventArgs args)
    {
        try
        {
            var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: dataFolder);
            if (IsDisposed) return;
            await browser.EnsureCoreWebView2Async(environment);
            if (IsDisposed) return;
            var web = browser.CoreWebView2;
            web.Settings.IsStatusBarEnabled = false;
            web.Settings.AreBrowserAcceleratorKeysEnabled = false;
            web.NavigationStarting += (_, navigation) =>
            {
                if (Uri.TryCreate(navigation.Uri, UriKind.Absolute, out var destination) && origin.IsBaseOf(destination)) return;
                navigation.Cancel = true;
                if (destination is not null) OpenLink(destination);
            };
            web.NewWindowRequested += (_, request) =>
            {
                request.Handled = true;
                if (Uri.TryCreate(request.Uri, UriKind.Absolute, out var destination)) OpenLink(destination);
            };
            web.Navigate(origin.AbsoluteUri);
            _ = CheckUpdates(false);
        }
        catch (Exception error)
        {
            if (IsDisposed) return;
            MessageBox.Show(this, "Не вдалося відкрити вікно ITA WorkHours.\n\n" + error.Message,
                Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    private async Task CheckUpdates(bool manual)
    {
        if (checkingUpdates) return;
        checkingUpdates = true;
        var cancellationToken = updateLifetime.Token;
        try
        {
            var result = await updates.Check(cancellationToken);
            if (cancellationToken.IsCancellationRequested || IsDisposed) return;
            if (result.State == UpdateState.Available)
            {
                if (MessageBox.Show(this,
                    $"Доступна версія {result.Version}. У вас встановлена {ReleaseUpdates.CurrentLabel}. Оновити й перезапустити застосунок?\n\nПеред оновленням збережіть відкриті форми.",
                    Text, MessageBoxButtons.YesNo, MessageBoxIcon.Information, MessageBoxDefaultButton.Button2) == DialogResult.Yes)
                {
                    Text = $"ITA WorkHours — завантаження версії {result.Version}…";
                    await DesktopUpdate.Prepare(result, cancellationToken);
                    Close();
                }
            }
            else if (manual)
            {
                var message = result.State switch
                {
                    UpdateState.Current => $"Встановлено актуальну версію {ReleaseUpdates.CurrentLabel}.",
                    UpdateState.AccessUnavailable => "GitHub не надав доступ до релізів. Спробуйте відкрити їх у браузері.",
                    _ => "Останній реліз GitHub не містить сумісної збірки для Windows x64."
                };
                MessageBox.Show(this, message, Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
        }
        catch (Exception error) when (error is HttpRequestException or JsonException or OperationCanceledException or
            IOException or UnauthorizedAccessException or FormatException or Win32Exception or InvalidOperationException)
        {
            if ((manual || Text.Contains("завантаження версії")) && !cancellationToken.IsCancellationRequested && !IsDisposed)
                MessageBox.Show(this, "Не вдалося завершити оновлення. Повторіть спробу або відкрийте релізи на GitHub.",
                    Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
        finally
        {
            if (!IsDisposed) Text = $"ITA WorkHours {ReleaseUpdates.CurrentLabel}";
            checkingUpdates = false;
        }
    }

    private void OpenLink(Uri destination)
    {
        if (destination.Scheme is not ("http" or "https")) return;
        try { Process.Start(new ProcessStartInfo(destination.AbsoluteUri) { UseShellExecute = true }); }
        catch (Win32Exception)
        {
            MessageBox.Show(this, "Не вдалося відкрити посилання в браузері.", Text,
                MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }
}
