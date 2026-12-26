using System.Globalization;

namespace OM35.Desktop;

/// One native drawing surface for the entire month, with half-open time boundaries.
public sealed partial class Timesheet : Control
{
    const double Header = 45, DateWidth = 64, Totals = 170;
    double CellWidth => (Bounds.Width - DateWidth - Totals) / 48;
    double RowHeight => (Bounds.Height - Header) / state.Month.Days;
    readonly Dictionary<(string, double, IBrush), FormattedText> cache = [];
    public override void Render(DrawingContext dc)
    {
        double w = Bounds.Width, h = Bounds.Height, dx = CellWidth, dy = RowHeight, edge = w - Totals;
        if (dx <= 0 || dy <= 0 || state.Person is not { } p) return;
        void Label(string value, double x, double y, IBrush color, double size = 12)
        {
            var key = (value, size, color);
            if (!cache.TryGetValue(key, out var txt))
                cache[key] = txt = new FormattedText(value, CultureInfo.InvariantCulture, FlowDirection.LeftToRight,
                    new Typeface(Font, FontStyle.Normal, FontWeight.Medium), size, color);
            dc.DrawText(txt, new Point(x - txt.Width / 2, y - txt.Height / 2));
        }
        void Fill(double x, double y, double width, double height, IBrush color) =>
            dc.DrawRectangle(color, null, new Rect(x, y, width, height));
        Fill(0, 0, w, h, Paper);
        Fill(0, 0, w, Header, Back);
        Fill(0, 0, DateWidth, h, Rail);
        var areas = state.Grid.Areas;
        Label(english ? "Day" : "日期", 32, 22, Sub);
        for (int i = 0; i < 24; i++)
        {
            double x = DateWidth + dx * i * 2;
            if (areas.Any(r => i * 2 <= r.Right && i * 2 + 1 >= r.Left)) Fill(x, 0, dx * 2, Header, Mint);
            Label($"{i:00}", x + dx, 12, Text);
            Label("00", x + dx * .5, 34, Sub, Math.Min(10, dx * .76));
            Label("30", x + dx * 1.5, 34, Sub, Math.Min(10, dx * .76));
        }
        for (int i = 0; i < 4; i++) Label(english ? new[] { "Work", "OT", "Rest", "Note" }[i] : new[] { "工时", "加班", "休息", "备注" }[i], edge + Totals / 4 * (i + .5), 22, Sub);
        var highlighted = state.Highlight;
        var result = state.Checks[state.Current.Selected];
        for (int d = 1; d <= state.Month.Days; d++)
        {
            var date = state.Month.Date.AddDays(d - 1);
            string s = p.Marks[d - 1];
            double y = Header + dy * (d - 1), center = y + dy / 2;
            bool weekend = weekends && date.DayOfWeek is (DayOfWeek.Saturday or DayOfWeek.Sunday);
            if (weekend) Fill(0, y, w, dy, Rail);
            if (areas.Any(r => d >= r.Top && d <= r.Bottom)) Fill(0, y, DateWidth, dy, Mint);
            bool warning = result.Findings.Any(x => x.Day == d);
            if (warning) Fill(0, y, DateWidth, dy, Warm);
            Label($"{d:00}", 16, center, warning ? Alert : Text);
            Label(english ? date.ToString("ddd", CultureInfo.InvariantCulture) : "周" + "日一二三四五六"[(int)date.DayOfWeek], 44, center, weekend ? Accent : Sub, 11);
            for (int j = 0; j < 48; j++)
            {
                double x = DateWidth + dx * j;
                char c = s[j];
                if (!p.OnBoard(d, j))
                {
                    Fill(x, y, dx, dy, Back);
                    dc.DrawLine(new Pen(Line), new Point(x, y + dy), new Point(x + dx, y));
                }
                else if (c != '0')
                {
                    var inset = bars ? Math.Min(4, dy * .18) : 0;
                    Fill(x, y + inset, dx, dy - 2 * inset, c == 'V' ? Work : Extra);
                    if (!bars || j == 0 || s[j - 1] != c || !p.OnBoard(d, j - 1))
                        Label(c.ToString(), x + dx / 2, center, c == 'V' ? Accent : Purple, Math.Min(11, dy * .72));
                }
                if (highlighted != null && date.AddMinutes(j * 30) >= highlighted.Start && date.AddMinutes(j * 30) < highlighted.End)
                    Fill(x, y + dy - 2, dx, 2, Alert);
            }
            string active = p.Daily(d);
            if (active.Length > 0)
            {
                var work = active.Count(c => c != '0') * .5;
                var extra = active.Count(c => c == 'X') * .5;
                Label($"{work:F1}", edge + 21, center, Text);
                Label(extra == 0 ? "–" : $"{extra:F1}", edge + 64, center, extra > 0 ? Purple : Sub);
                Label($"{active.Length * .5 - work:F1}", edge + 106, center, Sub);
            }
            if (p.Remarks.ContainsKey(d) || p.Events.Any(e => e.Day == d)) Label("≡", edge + 149, center, Accent, 16);
            Fill(0, y, w, 1, date.DayOfWeek == DayOfWeek.Monday ? Hard : Line);
        }
        for (int j = 0; j <= 48; j++)
        {
            var y = j % 2 == 0 ? 0 : Header;
            Fill(DateWidth + j * dx, y, 1, bars ? Header - y : h - y, j % 4 == 0 ? Hard : Line);
        }
        for (int i = 1; i <= 3; i++) Fill(edge + Totals / 4 * i, 0, 1, h, Line);
        Fill(0, 0, w, 1, Hard);
        Rect BorderOf(Selection area) => new(DateWidth + dx * area.Left + 1, Header + dy * (area.Top - 1) + 1,
            area.Width * dx - 2, area.Height * dy - 2);
        foreach (var area in areas)
            dc.DrawRectangle(null, new Pen(Accent, 2), BorderOf(area));
        if (preview is { } target)
            dc.DrawRectangle(Ink("#1969D8BD"), new Pen(Accent, 1.5, DashStyle.Dash), BorderOf(target));
        if (state.Grid.Source is { } clip && clip.Index == state.Current.Selected)
            dc.DrawRectangle(null, new Pen(clip.Cut ? Ink("#EB8926") : Accent, 2, DashStyle.Dash),
                BorderOf(clip.Area).Deflate(2));
        if (state.Grid.CanCopy)
        {
            var corner = BorderOf(state.Grid.Active).BottomRight;
            Fill(corner.X - 4, corner.Y - 4, 8, 8, Paper);
            Fill(corner.X - 3, corner.Y - 3, 6, 6, Accent);
        }
    }
}
