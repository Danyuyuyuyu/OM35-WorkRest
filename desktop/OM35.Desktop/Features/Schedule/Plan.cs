namespace OM35.Desktop;

public sealed partial class MainWindow
{
    int job;
    bool port;
    int department;
    // Preserve typed periods when theme, language or window size rebuilds the current editor.
    sealed record ShiftEditor(Job Job, bool Port, List<(TextBox A, TextBox B)> Fields);
    ShiftEditor? editorState;
    static int Department(int id) => id switch { 19 => 3, 4 or 5 or 6 or 7 or 15 or 16 or 17 or 18 => 2, _ => 1 };
    Control PlanSide()
    {
        var list = V(4, SideTitle(L("排班范围")));
        for (int i = 0; i < 4; i++)
        {
            int key = i;
            list.Children.Add(SideRow(new[] { "users", "ship", "gear", "folder" }[i], new[] { L("全部岗位"), L("甲板部"), L("轮机部"), L("事务部") }[i],
                i == department, () => SwitchPlan(() => department = key), Month.Page1.Where((_, n) => key == 0 || Department(n) == key).Count().ToString()));
        }
        list.Children.Add(SideTitle(L("班次工具")));
        if (Current != null) list.Children.Add(SideRow("upload", L("粘贴排班"), false, PasteSchedule));
        list.Children.Add(SideRow("copy", port ? L("复制到海上") : L("复制到在港"), false, CopyPlan));
        list.Children.Add(SideRow("entry", L("预填工时"), false, Prefill));
        return Box(Rows("*,Auto", Scroll(list), Note(L("Excel 首页 · PAGE 1\n计划和实填分别保存"))), Rail, 9);
    }
    void ApplyPlan(List<Job> jobs)
    {
        var next = Month with { Page1 = jobs, Ship = Month.Ship with { Updated = DateTime.Today.ToString("yyyy-MM-dd") } };
        vm.Commit(next, vm.Current.Selected, "修改排班前");
        ResetPlanEditor();
    }
    async void CopyPlan()
    {
        if (Current == null) { Warn(new InvalidOperationException(L("请先建立月表"))); return; }
        try { CapturePlan(); }
        catch (Exception ex) { Warn(ex); return; }
        Refresh();
        if (await Dialog(L("复制全部岗位"), Note(English ? $"Save all drafts and copy {(port ? "port" : "sea")} schedules to the other mode. Recorded hours stay intact." : $"保存全部草稿并用{(port ? L("在港") : L("海上"))}计划覆盖另一套班次。现有实际工时保持不变。"), L("复制"),
            () => ApplyPlan(DraftPlan.Items.Select(j => port ? j with { Sea = j.Port } : j with { Port = j.Sea }).ToList()))) Refresh();
    }
    async void Prefill()
    {
        if (Current == null) { Warn(new InvalidOperationException(L("请先添加船员"))); return; }
        try { CapturePlan(); }
        catch (Exception e) { Warn(e); return; }
        Refresh();
        var all = new CheckBox { Content = L("应用至全船匹配人员") };
        var status = T("", 13, Sub, false, true);
        void Preview()
        {
            var selectedCrew = Month.Crew.Where((_, i) => all.IsChecked == true || vm.Current.Selected == i).ToList();
            var missing = selectedCrew.Where(c => ScheduleMatcher.Find(DraftPlan.Items, c.Rank) == null)
                .Select(c => $"{c.Name} ({c.Rank})").ToArray();
            var alias = selectedCrew.Any(p => p.Rank.Trim().Equals("AB", StringComparison.OrdinalIgnoreCase));
            status.Text = $"{L("匹配人数")}  {selectedCrew.Count - missing.Length} / {selectedCrew.Count}" +
                (alias ? "\nAB → AB1" : "") +
                (missing.Length > 0 ? "\n" + L("跳过") + "  " + string.Join(", ", missing) : "");
        }
        all.IsCheckedChanged += (_, _) => Preview();
        Preview();
        if (await Dialog(L("预填工时"), V(12, T($"{Current.Name}　·　{(port ? L("在港") : L("海上"))}", 16, Text, true), all, status,
            Note(L("确认时同时保存排班草稿和预填工时，保留加班、备注及事件。未匹配的人员将跳过，操作前会保存快照。"))),
            L("确认预填"), () => vm.Prefill(port, all.IsChecked == true, [.. DraftPlan.Items])))
        {
            ResetPlanEditor();
            Navigate(0);
        }
    }
    static Control Lane(string pattern)
    {
        var lane = new Grid { Height = 16, Background = Rail, ColumnDefinitions = new ColumnDefinitions(string.Join(",", Enumerable.Repeat("*", 48))) };
        for (int i = 0; i < 48;)
        {
            if (pattern[i] == '0') { i++; continue; }
            int start = i++;
            while (i < 48 && pattern[i] != '0') i++;
            var span = new Border { Background = Ink(start < 24 ? "#52BAA9" : "#339C99"), CornerRadius = new CornerRadius(3) };
            Grid.SetColumn(span, start); Grid.SetColumnSpan(span, i - start); lane.Children.Add(span);
        }
        return lane;
    }
    Control Plan()
    {
        var h = Heading(L("排班管理"), English ? $"{Month.Year}-{Month.Month:00}  /  Used for prefilling hours and Excel PAGE 1" : $"{Month.Year} 年 {Month.Month} 月　 /　岗位计划用于工时预填及 Excel 首页", H(Btn(L("粘贴排班"), PasteSchedule, "upload"), Btn(L("预填工时"), Prefill, "entry", true)));
        if (Current == null) return Board(h, Note(L("请先在工时录入页添加第一名船员。")));
        var list = V(1);
        var ids = Enumerable.Range(0, Month.Page1.Count).Where(i => department == 0 || Department(i) == department).ToArray();
        if (!ids.Contains(job)) job = ids[0];
        string cols = Narrow ? "66,2*,*,44,40" : "84,1.2*,*,54,50";
        foreach (int i in ids)
        {
            var j = DraftPlan.Items[i]; var marks = j.Pattern(port);
            double hours = marks.Count(c => c == 'V') * .5;
            var row = Split(cols, T(j.Rank + (j == Month.Page1[i] ? "" : " *"), 13, j == Month.Page1[i] ? Text : Accent, true), T(System.Text.RegularExpressions.Regex.Replace(j.At(port), @"(\d{2})(\d{2})", "$1:$2").Replace(" ", "  "), 12, Sub), Lane(marks),
                T($"  {hours:F1}", 12, Text, true), T($"{24 - hours:F1}", 12, Sub));
            var button = ButtonOf(row, () => SwitchPlan(() => job = i), job == i ? Mint : Paper, Math.Clamp((Bounds.Height - 315) / 20, 31, 40));
            ToolTip.SetTip(button, j.At(port));
            list.Children.Add(button);
        }
        var switcher = H(Btn(L("海上"), () => SwitchPlan(() => port = false), "wave", active: !port), Btn(L("在港"), () => SwitchPlan(() => port = true), "anchor", active: port));
        var header = Split(cols, T(L("岗位"), 12, Sub), T(L("工作时段"), 12, Sub), Split("*,*,Auto", T("00", 11, Sub), T("12", 11, Sub), T("24", 11, Sub)), T(L(" 工时"), 12, Sub), T(L("休息"), 12, Sub));
        var rows = Scroll(list);
        rows.Loaded += (_, _) =>
        {
            int index = Array.IndexOf(ids, job);
            rows.Offset = new Vector(0, Math.Max(0, (index + 1) * (list.Children[0].Bounds.Height + 1) - rows.Viewport.Height));
        };
        var left = PanelOf(Rows("Auto,Auto,*", Caption(L("岗位排班表"), switcher), Box(header, Back, 10), rows));
        var active = DraftPlan.Items[job];
        var fields = V(10);
        var pairs = new List<(TextBox A, TextBox B)>();
        var status = T("", 14, Text, true, true);
        var dirty = T("", 12, Sub);
        void UpdateStatus()
        {
            if (!ReferenceEquals(editorState?.Fields, pairs)) return;
            try
            {
                var value = Job.Parse(EditorText(), out var marks);
                var work = marks.Count(c => c == 'V') * .5;
                status.Foreground = Text;
                status.Text = English ? $"Work {work:g} h · Rest {24 - work:g} h" : $"工时 {work:g} h　休息 {24 - work:g} h";
                dirty.Text = value == Month.Page1[job].At(port) && DraftPlan.Changed == 0 ? L("已保存的计划") : L("尚未保存排班");
            }
            catch (FormatException ex) { status.Text = Message(ex); status.Foreground = Alert; dirty.Text = L("尚未保存排班"); }
        }
        void Add(string a, string b)
        {
            if (pairs.Count >= 12) return;
            var begin = Input(a, "08:00"); var end = Input(b, "12:00"); pairs.Add((begin, end));
            begin.TextChanged += (_, _) => UpdateStatus();
            end.TextChanged += (_, _) => UpdateStatus();
            var row = Split("*,20,*,34", begin, T(" –", 14, Sub), end);
            var del = Small("trash", L("移除此段"), () => { pairs.Remove((begin, end)); fields.Children.Remove(row); UpdateStatus(); });
            Grid.SetColumn(del, 3); row.Children.Add(del); fields.Children.Add(row); UpdateStatus();
        }
        if (editorState is { } previous && ReferenceEquals(active, previous.Job) && port == previous.Port)
        {
            foreach (var pair in previous.Fields) Add(pair.A.Value(), pair.B.Value());
        }
        else foreach (var part in active.At(port).Split(' ', StringSplitOptions.RemoveEmptyEntries))
        {
            var times = part.Split('-');
            Add(Job.Time(Job.Slot(times[0])), Job.Time(Job.Slot(times[1])));
        }
        editorState = new(active, port, pairs);
        UpdateStatus();
        var editor = V(14, Split("*,Auto", T(active.Rank, 18, Text, true), Tag(port ? L("在港") : L("海上"))),
            Split("*,*", T(L("开始"), 12, Sub), T(L("结束"), 12, Sub)), fields, Btn(L("添加时段"), () => Add("", ""), "plus", active: true),
            Box(V(5, dirty, status), Rail, 14, 6),
            Btn(L("保存排班"), SavePlan, "save", true),
            Btn(L("复制上一岗位"), CopyPrevious, "copy"),
            Btn(L("海上复制到在港"), CopySea, "arr"),
            Btn(L("恢复默认班次"), ResetShift, "history"),
            Note(L("Ctrl+S 保存所有草稿，Ctrl+D 复制上一岗位，Alt+→ 海上复制到在港，Esc 放弃全部修改。")));
        var right = PanelOf(Rows("Auto,*", Caption(L("编辑班次")), Scroll(Box(editor, null, 16))));
        return Board(h, SplitBody(left, right, Narrow ? "*,12,270" : "*,16,322"));
    }
}
