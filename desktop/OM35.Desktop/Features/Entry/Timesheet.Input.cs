namespace OM35.Desktop;

public sealed partial class Timesheet
{
    enum Gesture { None, Cells, Days, Hours, Slots, Fill }
    readonly Workspace state;
    readonly bool bars, english, weekends;
    readonly Action selectionChanged;
    readonly Action<int> note;
    readonly Action<int, int> extend;
    Gesture gesture;
    Selection? preview;
    int hoverDay;
    Selection[] prior = [];
    (int Day, int Slot) anchor, tip;

    public Timesheet(Workspace state, bool bars, bool english, bool weekends, Action selectionChanged, Action<int> note, Action<int, int> extend)
    {
        this.state = state;
        this.bars = bars;
        this.english = english;
        this.weekends = weekends;
        this.selectionChanged = selectionChanged;
        this.note = note;
        this.extend = extend;
        var active = state.Grid.Active;
        anchor = (active.Top, active.Left);
        tip = (active.Bottom, active.Right);
    }

    (int Day, int Slot) Position(Point pt) => (Math.Clamp(1 + (int)((pt.Y - Header) / RowHeight), 1, state.Month.Days),
        Math.Clamp((int)((pt.X - DateWidth) / CellWidth), 0, 47));

    bool OnHandle(Point pt)
    {
        var r = state.Grid.Active;
        return state.Grid.CanCopy && Math.Abs(pt.X - DateWidth - (r.Right + 1) * CellWidth + 1) <= 4 &&
            Math.Abs(pt.Y - Header - r.Bottom * RowHeight + 1) <= 4;
    }

    void SelectTo(int day, int slot)
    {
        tip = (day, slot);
        var r = Selection.Between(anchor.Day, anchor.Slot, day, slot);
        var area = gesture switch
        {
            Gesture.Days => new Selection(r.Top, 0, r.Bottom, 47),
            Gesture.Hours => new Selection(1, r.Left / 2 * 2, state.Month.Days, r.Right / 2 * 2 + 1),
            Gesture.Slots => new Selection(1, r.Left, state.Month.Days, r.Right),
            _ => r
        };
        state.Grid.Set([.. prior, area]);
        selectionChanged();
        InvalidateVisual();
    }

    protected override void OnPointerPressed(PointerPressedEventArgs e)
    {
        var pt = e.GetPosition(this);
        var (d, t) = Position(pt);
        var buttons = e.GetCurrentPoint(this).Properties;
        bool right = buttons.IsRightButtonPressed;
        if (!right && !buttons.IsLeftButtonPressed) return;
        Focus();
        if (!right && OnHandle(pt)) gesture = Gesture.Fill;
        else
        {
            if (pt.X >= Bounds.Width - 42 && pt.Y >= Header && !right) { note(d); return; }
            if (pt.X >= Bounds.Width - Totals) return;
            if (pt.Y < Header && pt.X < DateWidth)
            {
                state.Grid.SelectAll();
                selectionChanged(); InvalidateVisual();
                return;
            }
            var kind = pt.Y < Header ? (pt.Y < 24 ? Gesture.Hours : Gesture.Slots)
                : pt.X < DateWidth ? Gesture.Days : Gesture.Cells;
            if (right && state.Grid.Areas.Any(r => kind switch
            {
                Gesture.Days => d >= r.Top && d <= r.Bottom,
                Gesture.Slots or Gesture.Hours => t >= r.Left && t <= r.Right,
                _ => r.Contains(d, t)
            })) return;
            gesture = kind;
            bool append = (e.KeyModifiers & (KeyModifiers.Control | KeyModifiers.Meta)) != 0;
            prior = append ? [.. state.Grid.Areas] : [];
            if (!e.KeyModifiers.HasFlag(KeyModifiers.Shift)) anchor = (d, t);
            SelectTo(d, t);
        }
        if (right) { gesture = Gesture.None; return; }
        e.Pointer.Capture(this);
        e.Handled = true;
    }

    protected override void OnPointerMoved(PointerEventArgs e)
    {
        var point = e.GetPosition(this);
        var (d, t) = Position(point);
        if (gesture == Gesture.None)
        {
            int day = point.X >= Bounds.Width - 42 && point.Y >= Header ? d : 0;
            if (day == hoverDay) return;
            hoverDay = day;
            string? tip = null;
            if (day > 0 && state.Person is { } person)
            {
                var lines = new List<string>();
                if (person.Remarks.TryGetValue(day, out var text)) lines.Add(text);
                foreach (var item in person.Events.Where(x => x.Day == day))
                {
                    var kind = ShipEvent.Types[item.Type];
                    lines.Add($"{Job.Time(item.StartSlot)}–{Job.Time(item.EndSlot)}  {(english ? kind.English : kind.Chinese)}  {item.Detail}");
                }
                if (lines.Count > 0) tip = string.Join(Environment.NewLine, lines);
            }
            ToolTip.SetTip(this, tip == null ? null : new TextBlock { Text = tip, TextWrapping = TextWrapping.Wrap, MaxWidth = 370 });
            return;
        }
        if (e.Pointer.Captured != this) return;
        if (gesture == Gesture.Fill)
        {
            preview = state.Grid.Active.Extend(d, t);
            InvalidateVisual();
        }
        else SelectTo(d, t);
    }

    protected override void OnPointerReleased(PointerReleasedEventArgs e)
    {
        if (gesture == Gesture.None || e.Pointer.Captured != this) return;
        var (d, t) = Position(e.GetPosition(this));
        bool fill = gesture == Gesture.Fill;
        if (!fill) SelectTo(d, t);
        gesture = Gesture.None;
        preview = null;
        e.Pointer.Capture(null);
        if (fill) extend(d, t);
        e.Handled = true;
    }

    protected override void OnPointerCaptureLost(PointerCaptureLostEventArgs e)
    {
        gesture = Gesture.None;
        preview = null;
        InvalidateVisual();
        base.OnPointerCaptureLost(e);
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        bool shift = e.KeyModifiers.HasFlag(KeyModifiers.Shift);
        var (dd, dt) = e.Key switch
        {
            Key.Left => (0, -1),
            Key.Right => (0, 1),
            Key.Up => (-1, 0),
            Key.Down => (1, 0),
            Key.Tab => (0, shift ? -1 : 1),
            _ => (0, 0)
        };
        if (dd == 0 && dt == 0) return;
        var day = Math.Clamp(tip.Day + dd, 1, state.Month.Days);
        var slot = Math.Clamp(tip.Slot + dt, 0, 47);
        if (!shift || e.Key == Key.Tab) anchor = (day, slot);
        prior = [];
        SelectTo(day, slot);
        e.Handled = true;
    }
}
