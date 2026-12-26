namespace OM35.Desktop;

public sealed partial class MainWindow
{
    int rule;
    Finding? selected;
    Control ReviewSide()
    {
        var issues = vm.Issues;
        int notes = vm.Checks.Count(c => c.Notes.Count > 0);
        var panel = V(3, SideTitle(L("复核范围")), SideRow("users", L("全船提示"), rule == 0, () => Navigate(1), issues.Count.ToString()),
            SideRow("alert", L("资料不足"), rule == 7, () => { rule = 7; Refresh(); }, vm.Checks.Count(c => c.MinRest7d == null).ToString()),
            SideRow("info", L("记录与事件"), rule == 6, () => { rule = 6; Refresh(); }, notes.ToString()), SideTitle(L("按规则筛选")));
        for (int i = 1; i <= 5; i++)
        {
            int k = i;
            panel.Children.Add(SideRow("R" + k, new[] { "", L("24 小时休息"), L("7 天休息"), L("两段休息"), L("连续休息"), L("休息间隔") }[k], rule == k,
                () => { rule = k; selected = null; Refresh(); }, issues.Count(x => x.Rule == k).ToString()));
        }
        return Box(Rows("*,Auto", Scroll(panel), Note(L("当前检查方案\nLR-2025.04 / 2.5\n按常规阈值初筛"))), Rail, 9);
    }

    Control Review()
    {
        var issues = vm.Issues;
        var header = Heading(L("违规复核"), English ? $"{Month.Year}-{Month.Month:00}   /   Findings {issues.Count} · Crew affected {vm.Checks.Count(c => c.Findings.Count != 0)}" : $"{Month.Year} 年 {Month.Month} 月　 /　{issues.Count} 项提示，涉及 {vm.Checks.Count(c => c.Findings.Count != 0)} 人",
            Btn(L("规则说明"), async () => await Dialog("LR-2025.04 / 2.5", V(16, Enumerable.Range(1, 5)
                .Select(k => T($"R{k}　{L(Checker.Descriptions[k])}", 14, Text, false, true)).ToArray())), "book", active: true));
        if (rule is 6 or 7)
        {
            var list = V(10);
            foreach (var c in vm.Checks.Where(x => rule == 7 ? x.MinRest7d == null : x.Notes.Count > 0))
                list.Children.Add(Box(V(6, T(c.Person.Name, 15, Text, true), T(string.Join("　·　", c.Notes.Select(CheckNote)), 13, Sub, false, true)), Rail, 14, 6));
            if (list.Children.Count == 0) list.Children.Add(Note(L("当前范围没有相关记录。")));
            return Board(header, PanelOf(Scroll(Box(list, null, 16))));
        }
        issues = issues.Where(x => rule == 0 || rule == x.Rule).ToList();
        if (issues.Count == 0) return Board(header, PanelOf(Box(V(12, T(L("当前范围未检出违规"), 20, Accent, true),
            T(L("请结合在船时间、完整窗口及事件提示复核。"), 14, Sub), Btn(L("查看记录与事件"), () => { rule = 6; Refresh(); }, "info", active: true)), Paper, 25)));
        if (selected == null || !issues.Contains(selected)) selected = issues[0];
        var listPanel = V(0);
        int selectionIndex = issues.IndexOf(selected);
        foreach (var f in issues)
        {
            var crew = Month.Crew.First(c => c.Sheet == f.Sheet);
            var title = V(5, T(crew.Name + "　" + L(Checker.Titles[f.Rule]), 13, Text, true), T(f.Label, 12, Sub));
            title.Margin = new Thickness(10, 0, 0, 0);
            var row = Split("40,*,Auto", Tag(f.Code, true), title, T($"{f.Actual:F1} h", 14, Alert, true));
            var b = ButtonOf(row, () => { selected = f; Refresh(); }, f == selected ? Mint : Paper, 68);
            b.CornerRadius = new CornerRadius(0);
            b.BorderThickness = new Thickness(f == selected ? 3 : 0, 0, 0, 1);
            b.BorderBrush = f == selected ? Accent : Line;
            b.Padding = new Thickness(13, 0);
            listPanel.Children.Add(b);
        }
        var scroll = Scroll(listPanel);
        scroll.Loaded += (_, _) => scroll.Offset = new Vector(0, Math.Max(0, selectionIndex * 68 - scroll.Viewport.Height + 68));
        var queue = PanelOf(Rows("Auto,*", Caption(L("待复核记录"), T(English ? $"Total {issues.Count}" : $"共 {issues.Count} 项", 12, Sub)), scroll));
        return Board(header, SplitBody(queue, Details(selected)));
    }
    Control Details(Finding f)
    {
        var p = Month.Crew.First(c => c.Sheet == f.Sheet);
        Control Stat(string text, double hours, IBrush color) => V(6, T(text, 12, Sub), T($"{hours:F1} h", 22, color, true));
        var nums = Split("*,*,*", Stat(new[] { "", L("累计休息"), L("累计休息"), L("最长两段合计"), L("最长连续休息"), L("休息间隔") }[f.Rule], f.Actual, Text),
            Stat(f.Rule == 5 ? L("允许上限") : L("要求下限"), f.Limit, Text), Stat(f.Rule == 5 ? L("超出") : L("还差"), Math.Abs(f.Actual - f.Limit), Alert));
        int width = (int)(f.End - f.Start).TotalMinutes / 30;
        var first = (int)(f.Start - Month.Date).TotalMinutes / 30;
        var segments = new Grid();
        var values = string.Concat(p.Marks);
        int t = 0;
        while (t < width)
        {
            int start = t;
            char State(int j) => j < 0 || j >= Month.Days * 48 ? '?' : values[j] == '0' ? '0' : 'V';
            char code = State(first + t++);
            while (t < width && State(first + t) == code) t++;
            var cell = T((t - start) * 9 > width && code != '?' ? $"{(t - start) * .5:g} h" : "", 12, Ink("#15364A"), true);
            cell.HorizontalAlignment = HorizontalAlignment.Center;
            var block = Box(cell, code == '?' ? Hard : code == '0' ? Ink("#81D9C9") : Ink("#B8CADD"));
            Grid.SetColumn(block, segments.ColumnDefinitions.Count);
            segments.ColumnDefinitions.Add(new ColumnDefinition(t - start, GridUnitType.Star));
            segments.Children.Add(block);
        }
        segments.Height = 35;
        var timeline = V(8, Split("*,Auto", T(L("工休时间轴"), 15, Text, true), T(L("蓝灰 · 工作　青绿 · 休息　灰色 · 邻月"), 11, Sub)),
            Split("*,Auto", T($"{f.Start:MM-dd HH:mm}", 12, Sub), T($"{f.End:MM-dd HH:mm}", 12, Sub)), segments);
        var details = V(Narrow ? 11 : 17, Split("Auto,*,Auto", Tag(f.Code, true), T("  " + L(Checker.Titles[f.Rule]), 19, Text, true), T(p.Rank + "  " + p.Name, 14, Sub, true)),
            H(Icon("time"), T(f.Label, 14, Sub)), Box(nums, Rail, 15, 8), timeline);
        if (f.RestPeriods.Length > 0)
        {
            details.Children.Add(T(L("窗口内休息明细"), 15, Text, true));
            foreach (var r in f.RestPeriods)
                details.Children.Add(Split("*,Auto", T($"{r.Start:MM-dd HH:mm} – {r.End:MM-dd HH:mm}", 13, Sub), T($"{r.Hours:F1} h", 14, Text, true)));
        }
        details.Children.Add(Note($"{f.Code}　{L(Checker.Descriptions[f.Rule])}\n{L("调钟、协议例外及补休情况需人工复核。")}"));
        return PanelOf(Box(Rows("*,48", Scroll(details), Split("*,Auto",
            Btn(L("备注与事件"), () => { vm.Jump(f); Notes(f.Day); }, "note"),
            Btn(L("定位到工时表"), () => { vm.Jump(f); page = 0; search = ""; Refresh(true); }, "focus", true))), Paper, 20));
    }
}
