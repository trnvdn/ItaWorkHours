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
    private readonly NotifyIcon tray;
    private readonly Icon appIcon;
    private readonly string closeModePath;
    private readonly ToolStripMenuItem exitOnClose;
    private readonly ToolStripMenuItem hideOnClose;
    private bool minimizeToTray;
    private bool exiting;
    private bool checkingUpdates;

    public WorkspaceWindow(Uri origin, string dataFolder, string closeModePath)
    {
        this.origin = origin;
        this.dataFolder = dataFolder;
        this.closeModePath = closeModePath;
        try { minimizeToTray = File.Exists(closeModePath) && File.ReadAllText(closeModePath) == "tray"; }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        appIcon = Icon.ExtractAssociatedIcon(Environment.ProcessPath!) ?? (Icon)SystemIcons.Application.Clone();
        Icon = appIcon;
        var trayMenu = new ContextMenuStrip();
        trayMenu.Items.Add("Відкрити ITA WorkHours", null, (_, _) => RestoreWindow());
        trayMenu.Items.Add("Вийти", null, (_, _) => ExitApplication());
        tray = new NotifyIcon { Text = "ITA WorkHours", Icon = appIcon, ContextMenuStrip = trayMenu };
        tray.DoubleClick += (_, _) => RestoreWindow();
        updates = new ReleaseUpdates(updateHttp);
        Text = $"ITA WorkHours {ReleaseUpdates.CurrentLabel}";
        MinimumSize = new Size(760, 560);
        Size = new Size(1250, 860);
        StartPosition = FormStartPosition.CenterScreen;
        Controls.Add(browser);
        var menu = new MenuStrip();
        var app = new ToolStripMenuItem("Застосунок");
        var closeMode = new ToolStripMenuItem("При закритті вікна");
        exitOnClose = new ToolStripMenuItem("Завершувати роботу", null, (_, _) => SetCloseMode(false)) { Checked = !minimizeToTray };
        hideOnClose = new ToolStripMenuItem("Згортати в трей", null, (_, _) => SetCloseMode(true)) { Checked = minimizeToTray };
        closeMode.DropDownItems.AddRange([exitOnClose, hideOnClose]);
        app.DropDownItems.Add(closeMode);
        app.DropDownItems.Add("Вийти", null, (_, _) => ExitApplication());
        menu.Items.Add(app);
        var help = new ToolStripMenuItem("Довідка");
        help.DropDownItems.Add("Перевірити оновлення…", null, async (_, _) => await CheckUpdates(true));
        help.DropDownItems.Add("Відкрити релізи на GitHub", null, (_, _) => OpenLink(ReleaseUpdates.Releases));
        menu.Items.Add(help);
        MainMenuStrip = menu;
        Controls.Add(menu);
        Shown += LoadWorkspace;
    }

    public void RestoreWindow()
    {
        if (exiting || IsDisposed) return;
        Show();
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        tray.Visible = false;
        Activate();
    }

    protected override async void OnActivated(EventArgs e)
    {
        base.OnActivated(e);
        if (exiting || browser.CoreWebView2 is not { } web) return;
        try { await web.ExecuteScriptAsync("window.dispatchEvent(new Event('ita-workspace-activate'))"); }
        catch (InvalidOperationException) { /* WebView is closing or restarting. */ }
        catch (System.Runtime.InteropServices.COMException) { /* WebView is unavailable. */ }
    }

    private void ExitApplication()
    {
        exiting = true;
        Close();
    }

    private void SetCloseMode(bool toTray)
    {
        try
        {
            File.WriteAllText(closeModePath, toTray ? "tray" : "exit");
            minimizeToTray = toTray;
            exitOnClose.Checked = !toTray;
            hideOnClose.Checked = toTray;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            MessageBox.Show(this, "Не вдалося зберегти режим закриття вікна.", Text,
                MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        if (!e.Cancel && !exiting && minimizeToTray && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            tray.Visible = true;
            Hide();
        }
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        updateLifetime.Cancel();
        updateLifetime.Dispose();
        tray.Visible = false;
        tray.ContextMenuStrip?.Dispose();
        tray.Dispose();
        base.OnFormClosed(e);
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        if (disposing) appIcon?.Dispose();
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
            web.Settings.IsPasswordAutosaveEnabled = false;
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
            ExitApplication();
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
            if (cancellationToken.IsCancellationRequested || IsDisposed || (!manual && !Visible)) return;
            if (result.State == UpdateState.Available)
            {
                if (MessageBox.Show(this,
                    $"Доступна версія {result.Version}. У вас встановлена {ReleaseUpdates.CurrentLabel}. Оновити й перезапустити застосунок?\n\nПеред оновленням збережіть відкриті форми.",
                    Text, MessageBoxButtons.YesNo, MessageBoxIcon.Information, MessageBoxDefaultButton.Button2) == DialogResult.Yes)
                {
                    Text = $"ITA WorkHours — завантаження версії {result.Version}…";
                    await DesktopUpdate.Prepare(result, cancellationToken);
                    ExitApplication();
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
