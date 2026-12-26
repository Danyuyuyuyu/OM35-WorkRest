using Avalonia.Media.Imaging;
using System.Text.Json;

namespace OM35.Desktop;

internal static class Ui
{
    public static bool Night;
    static readonly Dictionary<string, IBrush> Colors = [];
    public static IBrush Ink(string hex)
    {
        if (!Colors.TryGetValue(hex, out var brush)) Colors[hex] = brush = Brush.Parse(hex);
        return brush;
    }
    public static IBrush Paper => Ink(Night ? "#152637" : "#FFFFFF");
    public static IBrush Rail => Ink(Night ? "#122333" : "#F8FAFC");
    public static IBrush Back => Ink(Night ? "#0F1E2D" : "#F0F5F9");
    public static IBrush Line => Ink(Night ? "#2A4052" : "#DAE4EB");
    public static IBrush Hard => Ink(Night ? "#405A6C" : "#C2D1DE");
    public static IBrush Text => Ink(Night ? "#E0EDF8" : "#162F47");
    public static IBrush Sub => Ink(Night ? "#ADC1D3" : "#536C82");
    public static IBrush Accent => Ink(Night ? "#70DFCC" : "#007970");
    public static IBrush Mint => Ink(Night ? "#183F42" : "#D9F3EF");
    public static IBrush Alert => Ink(Night ? "#FF978C" : "#C3433A");
    public static IBrush Warm => Ink(Night ? "#4C3039" : "#FFF0EC");
    public static IBrush Work => Ink(Night ? "#1A554F" : "#BFEBE2");
    public static IBrush Extra => Ink(Night ? "#343E6E" : "#E0E3FF");
    public static IBrush Purple => Ink(Night ? "#BEC9FF" : "#5057B3");
    public static IBrush Nav => Ink(Night ? "#091B2A" : "#102B43");
    public static FontFamily Font => new(OperatingSystem.IsWindows() ? "Segoe UI, Microsoft YaHei UI" : "Helvetica Neue, PingFang SC");
    static readonly Dictionary<string, Bitmap> Images = [];
    static readonly Dictionary<string, string> Icons = JsonSerializer.Deserialize<Dictionary<string, string>>(App.Asset("Icons.json"))!;

    public static Image Picture(string name)
    {
        if (!Images.TryGetValue(name, out var value))
        {
            using var stream = App.Asset(name + ".png");
            Images[name] = value = new Bitmap(stream);
        }
        return new Image { Source = value, Stretch = Stretch.Fill };
    }
    public static Control Icon(string id, IBrush? color = null, double size = 17)
    {
        var path = new Avalonia.Controls.Shapes.Path
        {
            Data = Geometry.Parse(Icons[id]),
            Stroke = color ?? Sub,
            StrokeThickness = 1.8,
            StrokeLineCap = PenLineCap.Round,
            StrokeJoin = PenLineJoin.Round
        };
        return new Viewbox { Width = size, Height = size, Child = new Canvas { Width = 24, Height = 24, Children = { path } } };
    }
    public static TextBlock T(string s, double size = 14, IBrush? fg = null, bool bold = false, bool wrap = false) =>
        new()
        {
            Text = s,
            FontFamily = Font,
            FontSize = size,
            Foreground = fg ?? Text,
            FontWeight = bold ? FontWeight.SemiBold : FontWeight.Normal,
            VerticalAlignment = VerticalAlignment.Center,
            TextTrimming = TextTrimming.CharacterEllipsis,
            TextWrapping = wrap ? TextWrapping.Wrap : TextWrapping.NoWrap
        };
    public static Grid Split(string columns, params Control[] items)
    {
        var grid = new Grid { ColumnDefinitions = new ColumnDefinitions(columns) };
        for (int i = 0; i < items.Length; i++) { Grid.SetColumn(items[i], i); grid.Children.Add(items[i]); }
        return grid;
    }
    public static Grid Rows(string rows, params Control[] items)
    {
        var grid = new Grid { RowDefinitions = new RowDefinitions(rows) };
        for (int i = 0; i < items.Length; i++) { Grid.SetRow(items[i], i); grid.Children.Add(items[i]); }
        return grid;
    }
    public static StackPanel H(params Control[] items)
    {
        var s = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center, Spacing = 8 };
        s.Children.AddRange(items); return s;
    }
    public static StackPanel V(double gap, params Control[] items)
    {
        var s = new StackPanel { Spacing = gap }; s.Children.AddRange(items); return s;
    }
    public static Border Box(Control child, IBrush? bg = null, double pad = 0, double radius = 0, IBrush? stroke = null) =>
        new()
        {
            Background = bg,
            Child = child,
            Padding = new Thickness(pad),
            CornerRadius = new CornerRadius(radius),
            BorderBrush = stroke,
            BorderThickness = new Thickness(stroke == null ? 0 : 1),
            ClipToBounds = true
        };
    public static ScrollViewer Scroll(Control child) => new() { Content = child, HorizontalScrollBarVisibility = Avalonia.Controls.Primitives.ScrollBarVisibility.Disabled };
    public static Border Tag(string label, bool warning = false)
    {
        var b = Box(T(label, 12, warning ? Alert : Accent, true), warning ? Warm : Mint, 0, 5);
        b.Padding = new Thickness(8, 4); b.VerticalAlignment = VerticalAlignment.Center; return b;
    }
    public static Border Divider() => new() { Height = 22, Width = 1, Background = Hard, Margin = new Thickness(4, 0) };
    public static Button ButtonOf(Control label, Action action, IBrush? bg = null, double height = 35)
    {
        var b = new Button
        {
            Content = label,
            Height = height,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            HorizontalContentAlignment = HorizontalAlignment.Stretch,
            VerticalContentAlignment = VerticalAlignment.Center,
            Background = bg ?? Brushes.Transparent,
            CornerRadius = new CornerRadius(6),
            BorderThickness = new Thickness(0),
            Padding = new Thickness(10, 0),
            Cursor = new Cursor(StandardCursorType.Hand)
        };
        b.Click += (_, _) => action();
        return b;
    }
    public static Button Btn(string text, Action action, string icon = "", bool primary = false, bool active = false)
    {
        var color = primary ? Brushes.White : active ? Accent : Text;
        var row = H();
        row.HorizontalAlignment = HorizontalAlignment.Center;
        if (icon != "") row.Children.Add(Icon(icon, color));
        row.Children.Add(T(text, 13, color, true));
        return ButtonOf(row, action, primary ? Ink("#007E75") : active ? Mint : Brushes.Transparent);
    }
    public static Button Small(string icon, string label, Action action, IBrush? color = null)
    {
        var b = ButtonOf(Icon(icon, color, 18), action);
        b.Padding = new Thickness(6, 0); b.Width = 32; ToolTip.SetTip(b, label);
        Avalonia.Automation.AutomationProperties.SetName(b, label); return b;
    }
    public static TextBox Input(string text = "", string hint = "") => new()
    {
        Text = text,
        Watermark = hint,
        FontSize = 14,
        Foreground = Text,
        Background = Paper,
        BorderBrush = Hard,
        CornerRadius = new CornerRadius(5),
        MinHeight = 36
    };
    public static string Value(this TextBox input) => input.Text?.Trim() ?? "";
    public static Control Note(string text) => Box(Split("28,*", Icon("info", Accent), T(text, 13, Sub, false, true)), Back, 14, 7);
}
