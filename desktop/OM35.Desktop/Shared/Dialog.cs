namespace OM35.Desktop;

public sealed partial class MainWindow
{
    static Control Field(string label, Control control) => V(5, T(label, 12, Sub), control);
    async Task<bool> Dialog(string title, Control fields, string? ok = null, Action? submit = null, double width = 518)
    {
        var win = new Window
        {
            Title = title,
            Background = Paper,
            Foreground = Text,
            Width = width,
            SizeToContent = SizeToContent.Height,
            MaxHeight = Math.Max(520, Math.Min(780, Bounds.Height - 18)),
            CanResize = false,
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            FontFamily = Font,
            RequestedThemeVariant = RequestedThemeVariant
        };
        var error = T("", 13, Alert, false, true);
        win.AddHandler(TextBox.TextChangedEvent, (_, _) => error.Text = "");
        win.AddHandler(Avalonia.Controls.Primitives.SelectingItemsControl.SelectionChangedEvent, (_, _) => error.Text = "");
        var buttons = H(Btn(ok == null ? L("关闭") : L("取消"), () => win.Close(false)));
        buttons.HorizontalAlignment = HorizontalAlignment.Right;
        void Submit()
        {
            try { submit?.Invoke(); win.Close(true); }
            catch (Exception ex) { error.Text = Message(ex); }
        }
        if (ok != null) buttons.Children.Add(Btn(ok, Submit, primary: true));
        if (ok == L("保存") || ok == L("保存排班"))
            win.AddHandler(KeyDownEvent, (_, e) =>
            {
                if (e.Key != Key.S || (e.KeyModifiers & (KeyModifiers.Control | KeyModifiers.Meta)) == 0) return;
                e.Handled = true;
                Submit();
            }, Avalonia.Interactivity.RoutingStrategies.Tunnel);
        win.Content = Box(Rows("Auto,*,Auto", Box(T(title, 19, Text, true), null, 10),
            Scroll(Box(fields, null, 8)), V(6, error, buttons)), Paper, 16);
        win.KeyDown += (_, e) => { if (e.Key == Key.Escape) win.Close(false); };
        return await win.ShowDialog<bool>(this);
    }
}
