namespace OM35.Desktop;

public sealed partial class MainWindow
{
    bool bars;
    Timesheet? table;
    string search = "";
    Control Roster()
    {
        var list = V(3);
        var box = Input(search, L("搜索姓名或职位")); box.Height = 36;
        void Filter()
        {
            list.Children.Clear();
            for (int i = 0; i < Month.Crew.Count; i++)
            {
                int id = i;
                var p = Month.Crew[i];
                if (!(p.Name + " " + p.Rank).Contains(search, StringComparison.OrdinalIgnoreCase)) continue;
                int count = vm.Checks[i].Findings.Count;
                bool current = i == vm.Current.Selected;
                var row = Split("49,*,Auto", T(p.Rank, 11, current ? Accent : Sub, true), T(p.Name, 13, current ? Accent : Text, true),
                    count != 0 ? Tag(count.ToString(), true) : vm.Checks[i].MinRest7d == null ? Icon("info", Ink("#BA7F28"), 15) : Icon("tick", Accent, 15));
                var b = ButtonOf(row, () => { vm.Select(id); Refresh(true); }, current ? Mint : null, Narrow ? 34 : 38);
                b.Padding = new Thickness(7, 0);
                if (current) { b.BorderBrush = Accent; b.BorderThickness = new Thickness(3, 0, 0, 0); }
                ToolTip.SetTip(b, p.Name + "  ·  " + p.Rank);
                list.Children.Add(b);
            }
        }
        box.TextChanged += (_, _) => { search = box.Value(); Filter(); };
        Filter();
        var roster = Scroll(list);
        roster.Loaded += (_, _) =>
        {
            if (search.Length == 0) roster.Offset = new Vector(0, Math.Max(0, (vm.Current.Selected + 1) * (Narrow ? 37 : 41) - roster.Viewport.Height));
        };
        return Box(Rows("45,47,*,45",
            Split("*,Auto", T(English ? $"Crew   {Month.Crew.Count}" : $"船员名单   {Month.Crew.Count}", 15, Text, true), Small("plus", L("添加船员"), () => CrewDialog(false))),
            box, roster, Btn(L("添加船员"), () => CrewDialog(false), "plus", active: true)), Rail, 10);
    }
    Control Entry()
    {
        var month = H(Small("left", L("上月"), () => Run(() => vm.ChangeMonth(-1))),
            ButtonOf(T(English ? $"{Month.Year}-{Month.Month:00}" : $"{Month.Year} 年 {Month.Month:00} 月", 16, Text, true), ChooseMonth), Small("right", L("下月"), () => Run(() => vm.ChangeMonth(1))));
        if (Current is not { } p)
        {
            var splash = V(16, T(L("开始填写月表"), 24, Text, true), T(L("设置船名和月份，添加第一名船员后自动保存。"), 14, Sub),
                H(Btn(L("船舶设置"), ShipDialog, "ship", active: true), Btn(L("添加船员"), () => CrewDialog(false), "plus", true)),
                Btn(L("导入已有 .om35bak 备份"), Import, "upload"));
            splash.VerticalAlignment = VerticalAlignment.Center; splash.HorizontalAlignment = HorizontalAlignment.Center;
            return Rows("75,*", Box(month, Rail, 12), splash);
        }
        var result = vm.Checks[vm.Current.Selected];
        var alert = Tag(result.Findings.Count == 0 ? L("未检出违规") : English ? $"Findings {result.Findings.Count}" : $"{result.Findings.Count} 项提示", result.Findings.Count > 0);
        if (result.MinRest7d == null && result.Findings.Count == 0)
        {
            alert = Tag(L("资料不足"));
            alert.Background = Ink(Night ? "#4A392A" : "#FFF5DD");
            alert.Child = T(L("资料不足"), 12, Ink(Night ? "#F2C17C" : "#995E0E"), true);
        }
        var label = T(p.Name, 18, Text, true);
        label.MaxWidth = Narrow ? 125 : 240;
        var identity = V(2, H(label, Small("edit", L("编辑人员"), () => CrewDialog(true))),
            T(English ? $"{p.Rank} · {(p.Watchkeeper ? "Watch" : "Non-watch")} · {p.StartDay}–{p.EndDay}" : $"{p.Rank}　·　{(p.Watchkeeper ? L("值班") : L("非值班"))}　·　{p.StartDay}–{p.EndDay} 日", 12, Sub));
        identity.VerticalAlignment = VerticalAlignment.Center;
        var info = ButtonOf(alert, () =>
        {
            if (result.Findings.Count > 0) { page = 1; rule = 0; selected = result.Findings[0]; Refresh(); }
            else Coverage(result);
        });
        var total = p.Active;
        Control Metric(string label, int slots, string icon, IBrush bg, IBrush ink)
        {
            var row = H();
            if (!Narrow) row.Children.Add(Box(Icon(icon, ink, 20), bg, 8, 10));
            row.Children.Add(V(0, T(label, 12, Sub), T($"{slots * .5:F1} h", Narrow ? 16 : 20, Text, true)));
            return row;
        }
        var totals = H(Metric(L("本月工时"), total.Count(c => c != '0'), "time", Mint, Accent), Divider(),
            Metric(L("其中加班"), total.Count(c => c == 'X'), "extra", Extra, Purple), Divider(), Metric(L("本月休息"), total.Count(c => c == '0'), "moon", Back, Sub));
        var header = Split("Auto,*,Auto", H(month, Divider()), Split("Auto,Auto,*", identity, info, new Border()), totals);
        var selectedText = T("", 12, Accent, true);
        void SelectLabel()
        {
            var x = vm.Grid.Active;
            if (vm.Grid.Areas.Count > 1)
            {
                selectedText.Text = English ? $"{vm.Grid.Areas.Count} areas · {vm.Grid.SlotCount} cells · {vm.Grid.SlotCount * .5:g} h" : $"{vm.Grid.Areas.Count} 个区域　{vm.Grid.SlotCount} 格 · {vm.Grid.SlotCount * .5:g} h";
                return;
            }
            string unit = English ? "" : "日";
            selectedText.Text = $"{x.Top:00}{unit}" + (x.Height > 1 ? $"–{x.Bottom:00}{unit}" : "") + $"  {Job.Time(x.Left)}–{Job.Time(x.Right + 1)}   ·   {vm.Grid.SlotCount * .5:g} h";
        }
        SelectLabel();
        table = new Timesheet(vm, bars, English, options.Weekends, SelectLabel, Notes, (d, t) => Run(() => vm.Grid.Extend(d, t), true)) { Focusable = true, ClipToBounds = true, Cursor = new Cursor(StandardCursorType.Cross) };
        table.ContextRequested += (_, e) => { ShowEditMenu(); e.Handled = true; };
        var tools = H(Btn(L("V  工作"), () => Fill('V'), active: true), Btn(L("X  加班"), () => Fill('X')), Btn(L("B  休息"), () => Fill('0')),
            Divider(), Small("undo", L("撤销"), () => Run(vm.Undo, true)), Small("redo", L("重做"), () => Run(vm.Redo, true)), Divider());
        ((Button)tools.Children[1]).Background = Extra;
        var toolbar = H(Btn(L("更多"), ShowEditMenu, "down"), Btn(Narrow ? L("备注") : L("备注与事件"), () => Notes(vm.Grid.Active.Top), "note"), Divider(),
            Btn(L("网格"), () => { bars = false; Refresh(true); }, "entry", active: !bars), Btn(L("时间条"), () => { bars = true; Refresh(true); }, "bars", active: bars));
        return Rows("76,1,50,*", Box(header, Paper, 10), new Border { Background = Line },
            Box(Split("Auto,*,Auto", tools, selectedText, toolbar), Paper, 6), table);
    }
}
