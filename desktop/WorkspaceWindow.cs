using System.ComponentModel;
using System.Diagnostics;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace ItaWorkHours.Desktop;

internal sealed class WorkspaceWindow : Form
{
    private readonly WebView2 browser = new() { Dock = DockStyle.Fill };
    private readonly Uri origin;
    private readonly string dataFolder;

    public WorkspaceWindow(Uri origin, string dataFolder)
    {
        this.origin = origin;
        this.dataFolder = dataFolder;
        Text = "ITA WorkHours";
        MinimumSize = new Size(760, 560);
        Size = new Size(1250, 860);
        StartPosition = FormStartPosition.CenterScreen;
        Controls.Add(browser);
        Shown += LoadWorkspace;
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
        }
        catch (Exception error)
        {
            if (IsDisposed) return;
            MessageBox.Show(this, "Не вдалося відкрити вікно ITA WorkHours.\n\n" + error.Message,
                Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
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
