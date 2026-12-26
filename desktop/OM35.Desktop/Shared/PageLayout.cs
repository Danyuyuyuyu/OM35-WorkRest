namespace OM35.Desktop;

public sealed partial class MainWindow
{
    static Control Heading(string name, string description, Control actions)
    {
        var title = V(5, T(name, 22, Text, true), T(description, 13, Sub));
        title.VerticalAlignment = VerticalAlignment.Center;
        return Split("*,Auto", title, actions);
    }
    static Control Board(Control heading, Control content) => Box(Rows("76,*", heading, content), Back, 16);
    static Border PanelOf(Control child) => Box(child, Paper, 0, 10, Line);
    static Control Caption(string title, Control? extra = null) => Box(Split("*,Auto", T(title, 16, Text, true), extra ?? new Border()), Rail, 14);
    static Control SplitBody(Control a, Control b, string cols = "43*,16,57*") => Split(cols, a, new Border(), b);
    static Control SideTitle(string t) => Box(T(t, 12, Sub, true), null, 10);
    static Control SideRow(string icon, string text, bool active, Action action, string count = "")
    {
        Control badge = icon.StartsWith("R") ? T(icon, 13, active ? Accent : Text, true) : Icon(icon, active ? Accent : Sub);
        var row = Split("28,*,Auto", badge, T(text, 14, active ? Accent : Text, active), T(count, 13, Sub));
        var b = ButtonOf(row, action, active ? Mint : null, 42);
        if (active) { b.BorderBrush = Accent; b.BorderThickness = new Thickness(3, 0, 0, 0); }
        return b;
    }

}
