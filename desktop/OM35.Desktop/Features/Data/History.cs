namespace OM35.Desktop;

public sealed partial class MainWindow
{
    Control History()
    {
        var list = V(5);
        var actions = H();
        if (Current != null)
        {
            actions.Children.Add(Btn(L("清空工时"), ClearHours, "trash"));
            actions.Children.Add(Btn(L("创建本月快照"), () => Run(() => vm.Commit(Month, vm.Current.Selected, "手动快照")), "save", true));
        }
        var heading = Split("*,Auto", T($"{Month.Ship.Name}  ·  {Period(Month.Period)}", 16, Text, true), actions);
        foreach (var item in store.List(true).Where(x => x.Vessel == vm.Current.Vessel && x.Period == Month.Period))
        {
            var row = Split("*,88,172,Auto", T(L(item.Reason.Length == 0 ? "历史版本" : item.Reason), 14, Text, true),
                T(English ? $"{item.Count} crew" : $"{item.Count} 人", 13, Sub),
                T($"{DateTimeOffset.Parse(item.Saved):yyyy-MM-dd HH:mm:ss}", 13, Sub),
                H(Btn(L("导出 Excel"), () => ExportVersion(item), "download"), Btn(L("对比与恢复"), () => Compare(item), "history", active: true)));
            list.Children.Add(Box(row, Rail, 9, 6));
        }
        if (list.Children.Count == 0) list.Children.Add(Note(L("当前范围暂无已保存记录。")));
        return PanelOf(Box(Rows("60,*", heading, Scroll(list)), Paper, 16));
    }

    Draft Snapshot(SheetInfo info) => store.Read(info.Vessel, info.Period, info.Id)
        ?? throw new InvalidOperationException(L("找不到月表"));

    async void Compare(SheetInfo info)
    {
        try
        {
            var draft = Snapshot(info);
            var diff = MonthComparison.Compare(Month, draft.Data);
            var body = V(9, T($"{Month.Ship.Name}   ·   {Period(info.Period)}   ·   {L(info.Reason)}", 16, Text, true),
                Note(L("以下显示从当前月表恢复到所选版本的变化。恢复前将另存当前月表。")));
            if (diff.VesselChanged) body.Children.Add(T(L("船舶资料有变化"), 14, Alert));
            if (diff.Ranks.Length != 0) body.Children.Add(T(L("排班变更") + "  " + string.Join(", ", diff.Ranks), 14, Sub, false, true));
            if (!diff.VesselChanged && diff.Ranks.Length == 0 && diff.People.Count == 0)
                body.Children.Add(T(L("月表内容一致"), 14, Accent));
            foreach (var row in diff.People)
            {
                var p = (row.Snapshot ?? row.Current)!;
                var details = new List<string>();
                if (row.Current == null) details.Add(L("恢复此人"));
                if (row.Snapshot == null) details.Add(L("移除此人"));
                if (row.Profile) details.Add(L("人员资料"));
                if (row.Moved) details.Add(L("顺序"));
                if (row.Notes) details.Add(L("备注"));
                if (row.Events) details.Add(L("事件"));
                if (row.Slots > 0)
                {
                    double Hours(Person person) => person.Active.Count(c => c != '0') * .5;
                    details.Add($"{Hours(row.Current!):g} → {Hours(row.Snapshot!):g} h   ·   {row.Slots} {L("格变化")}");
                    details.Add(L("日期") + " " + string.Join(", ", row.Days));
                }
                var name = row.Current != null && row.Current.Name != p.Name ? row.Current.Name + " → " + p.Name : p.Name;
                body.Children.Add(Box(V(4, T($"{p.Rank}   {name}   ·   {p.Sheet}", 14, Text, true),
                    T(string.Join("   /   ", details), 13, Sub, false, true)), Rail, 10, 5));
            }
            if (await Dialog(L("恢复本月历史"), body, L("恢复"), () => vm.RestoreSnapshot(draft), 680)) Navigate(0);
        }
        catch (Exception e) { Warn(e); }
    }

    async void ExportVersion(SheetInfo info)
    {
        try
        {
            var draft = Snapshot(info);
            var path = await SavePath($"OM35_{info.Period}_v{info.Id}.xlsx", "xlsx");
            if (path == null) return;
            await Task.Run(() => Store.WriteFile(path, output => Workbook.Write(draft.Data, output)));
            await Dialog(L("已导出 Excel"), T(path, 14, Sub, false, true));
        }
        catch (Exception e) { Warn(e); }
    }

    async void ClearHours()
    {
        if (Current == null) return;
        var all = new CheckBox { Content = L("清空本月全员工时") };
        var body = V(12, T($"{Month.Ship.Name}   ·   {Period(Month.Period)}   ·   {Current.Name}", 15, Text, true), all,
            Note(L("默认只清空当前船员本月的全部工时和加班，包括在船范围外的标记。保留排班、备注和事件。清空前会保存整月快照。")));
        if (await Dialog(L("清空工时"), body, L("确认清空"), () => vm.ClearHours(all.IsChecked == true))) Refresh();
    }
}
