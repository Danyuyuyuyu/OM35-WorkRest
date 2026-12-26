namespace OM35.Desktop;

public sealed partial class MainWindow
{
    async void AppendCrew()
    {
        var input = Input("", L("从 Excel 复制后在这里粘贴"));
        input.AcceptsReturn = input.AcceptsTab = true;
        input.Height = 125;
        var status = T("", 13, Accent, true, true);
        var preview = V(4);
        MonthData Parse() => CrewBatch.Append(Month, input.Text ?? "");
        input.TextChanged += (_, _) =>
        {
            preview.Children.Clear();
            status.Text = "";
            if (string.IsNullOrEmpty(input.Text)) return;
            try
            {
                var parsed = Parse();
                int count = parsed.Crew.Count - Month.Crew.Count;
                status.Foreground = Accent;
                status.Text = English ? $"Adding {count} · New total {parsed.Crew.Count}" : $"新增 {count} 人　·　合计 {parsed.Crew.Count} 人";
                foreach (var p in parsed.Crew.Skip(Month.Crew.Count))
                {
                    var cells = Split("*,100,*,90,90", T(p.Name, 14, Text, true), T(p.Rank, 13),
                        T(p.CrewId, 13, Sub), T(p.Watchkeeper ? L("值班") : L("非值班"), 13), T(p.Sheet, 13, Sub));
                    preview.Children.Add(Box(cells, Rail, 9, 5));
                }
            }
            catch (Exception e) { status.Foreground = Alert; status.Text = Message(e); }
        };
        var paste = Btn(L("从剪贴板粘贴"), () => { input.Focus(); input.SelectAll(); input.Paste(); }, "copy", active: true);
        var body = V(10, Note(L("按姓名、职位、编号、值班属性的顺序粘贴，不含表头。后两列可省略。空白值班属性按排班推断，未知岗位默认非值班。新增人员默认整月在船。")),
            input, Split("*,Auto", status, paste),
            Box(Split("*,100,*,90,90", T(L("姓名"), 12), T(L("职位"), 12), T(L("船员编号"), 12), T(L("值班"), 12), T(L("工作表"), 12)), Back, 9), preview);
        if (await Dialog(L("批量添加"), body, L("确认添加"), () =>
            vm.Commit(Parse(), Month.Crew.Count, "批量添加前"), 690)) Refresh();
    }

    async void RemoveBatch()
    {
        var body = V(5, Note(L("仅移除勾选人员本月的全部记录，至少保留一人。操作前将保存整月快照。")));
        var boxes = Month.Crew.Select(p => new CheckBox { Content = $"{p.Rank}    {p.Name}    {p.CrewId}    ·    {p.Sheet}" }).ToArray();
        foreach (var box in boxes) body.Children.Add(box);
        var targets = new HashSet<int>();
        if (!await Dialog(L("批量移除"), body, L("核对名单"), () =>
        {
            targets = Enumerable.Range(0, boxes.Length).Where(i => boxes[i].IsChecked == true).ToHashSet();
            if (targets.Count == 0) throw new InvalidOperationException(L("请选择要移除的船员。"));
            if (targets.Count == boxes.Length) throw new InvalidOperationException(L("已保存的月表至少保留一名船员。"));
        })) return;
        var names = string.Join(Environment.NewLine, targets.Select(i => boxes[i].Content));
        if (await Dialog(L("移出本月名单"), V(12, T($"{Month.Ship.Name}   ·   {Period(Month.Period)}", 16, Text, true),
            T(names, 14, Alert, false, true), Note(L("仅移除勾选人员本月的全部记录，至少保留一人。操作前将保存整月快照。"))),
            L("确认移除"), () => CrewBatch.Remove(vm, targets))) Refresh();
    }
}
