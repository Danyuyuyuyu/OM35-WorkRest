namespace OM35.Desktop;

public sealed partial class MainWindow
{
    async void PasteSchedule()
    {
        if (Current == null) { Warn(new InvalidOperationException(L("请先建立月表"))); return; }
        if (PlanDirty()) { Warn(new InvalidOperationException(L("请先保存排班或按 Esc 放弃修改。"))); return; }
        var start = new ComboBox
        {
            ItemsSource = Month.Page1.Select(j => j.Rank).ToArray(),
            SelectedIndex = job,
            HorizontalAlignment = HorizontalAlignment.Stretch
        };
        var mode = new ComboBox
        {
            ItemsSource = new[] { L("海上"), L("在港") },
            SelectedIndex = port ? 1 : 0,
            HorizontalAlignment = HorizontalAlignment.Stretch
        };
        var source = Input("", L("从 Excel 复制后在这里粘贴"));
        source.AcceptsReturn = true; source.AcceptsTab = true; source.Height = 108;
        var rows = V(6);
        var result = T("", 13, Accent, true, true);
        IReadOnlyList<ScheduleChange> Parse() =>
            ScheduleImport.Preview(Month.Page1, start.SelectedIndex, mode.SelectedIndex == 1, source.Text ?? "");
        Control Cell(string old, string value)
        {
            string Label(string x) => x == "" ? L("全天休息") : x;
            return old == value ? T(Label(value), 12, Sub, false, true) :
                V(2, T(Label(old), 11, Sub, false, true), T("→ " + Label(value), 13, value == "" ? Alert : Accent, true, true));
        }
        void Preview()
        {
            rows.Children.Clear();
            result.Text = "";
            if (string.IsNullOrEmpty(source.Text)) return;
            try
            {
                var changes = Parse();
                int changed = changes.Count(x => x.Before != x.After);
                result.Foreground = Accent;
                result.Text = English ? $"{changed} of {changes.Count} ranks will change" : $"共 {changes.Count} 个岗位，变更 {changed} 个";
                foreach (var c in changes)
                    rows.Children.Add(Box(Split("88,*,*", T(c.After.Rank, 13, Text, true),
                        Cell(c.Before.Sea, c.After.Sea), Cell(c.Before.Port, c.After.Port)), Rail, 8, 4));
            }
            catch (Exception e) { result.Foreground = Alert; result.Text = Message(e); }
        }
        source.TextChanged += (_, _) => Preview();
        start.SelectionChanged += (_, _) => Preview();
        mode.SelectionChanged += (_, _) => Preview();
        var paste = Btn(L("从剪贴板粘贴"), () =>
        {
            source.Focus();
            source.SelectAll();
            source.Paste();
        }, "copy", active: true);
        var fields = V(10, Note(L("按 PAGE 1 的完整岗位顺序导入，不受部门筛选影响。一列写入指定班次，两列依次为海上、在港。空白格清空对应排班。")),
            Split("*,16,*", Field(L("起始岗位"), start), new Border(), Field(L("单列写入"), mode)), source,
            Split("*,Auto", result, paste),
            Box(Split("88,*,*", T(L("岗位"), 12, Sub), T(L("海上"), 12, Sub), T(L("在港"), 12, Sub)), Back, 8),
            rows, T(L("只更新排班计划，保留实际工时。"), 13, Sub));
        if (await Dialog(L("从 Excel 粘贴排班"), fields, L("保存排班"), () =>
        {
            var changes = Parse();
            if (changes.All(c => c.Before == c.After)) throw new InvalidOperationException(L("排班没有变化。"));
            ApplyPlan(ScheduleImport.Apply(Month.Page1, changes));
            department = 0; job = start.SelectedIndex; port = mode.SelectedIndex == 1;
        }, 700)) Refresh();
    }
}
