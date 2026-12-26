namespace OM35.Desktop;

public sealed partial class MainWindow
{
    double rosterOffset;
    Control CrewArchive()
    {
        var rows = V(3);
        var filter = Input("", L("按姓名、职位或编号搜索"));
        filter.Height = 36;
        filter.VerticalAlignment = VerticalAlignment.Center;
        var scroll = Scroll(rows);
        const string columns = "76,*,*,1.4*,156";
        void Reorder(int from, int to)
        {
            rosterOffset = scroll.Offset.Y;
            Run(() => CrewRoster.Move(vm, from, to));
        }
        scroll.Loaded += (_, _) =>
        {
            scroll.Offset = new Vector(0, rosterOffset);
            rosterOffset = 0;
        };
        void Draw()
        {
            rows.Children.Clear();
            for (int i = 0; i < Month.Crew.Count; i++)
            {
                int index = i;
                var person = Month.Crew[i];
                if (!($"{person.Name} {person.Rank} {person.CrewId}").Contains(filter.Value(), StringComparison.OrdinalIgnoreCase)) continue;
                var up = Small("up", L("上移"), () => Reorder(index, index - 1));
                var down = Small("down", L("下移"), () => Reorder(index, index + 1));
                up.IsEnabled = i > 0 && filter.Value() == "";
                down.IsEnabled = i + 1 < Month.Crew.Count && filter.Value() == "";
                var remove = Small("trash", L("移出本月名单"), () => RemoveCrew(index), Alert);
                remove.IsEnabled = Month.Crew.Count > 1;
                var actions = H(up, down, Small("edit", L("编辑船员"), () => CrewDialog(true, index)), remove);
                var name = T(person.Name, 14, Text, true);
                ToolTip.SetTip(name, person.Name);
                var id = T(person.CrewId.Length == 0 ? "—" : person.CrewId, 13, Sub);
                ToolTip.SetTip(id, person.CrewId);
                var period = T($"{person.StartDay:00}  {Job.Time(person.StartSlot)}  –  {person.EndDay:00}  {Job.Time(person.EndSlot)}", 13);
                rows.Children.Add(Box(Split(columns, T(person.Rank, 13, Accent, true), name, id, period, actions),
                    i == vm.Current.Selected ? Mint : Rail, 8, 5));
            }
            if (rows.Children.Count == 0) rows.Children.Add(Note(L("没有匹配的船员。")));
        }
        filter.TextChanged += (_, _) => Draw();
        Draw();
        var batchDelete = Btn(L("批量移除"), RemoveBatch, "trash");
        batchDelete.IsEnabled = Month.Crew.Count > 1;
        var top = Split("*,14,Auto", filter, new Border(), H(batchDelete, Btn(L("批量添加"), AppendCrew, "upload", active: true),
            Btn(L("添加船员"), () => CrewDialog(false), "plus", true)));
        var labels = Split(columns, T(L("职位"), 12, Sub), T(L("姓名"), 12, Sub), T(L("船员编号"), 12, Sub), T(L("在船日期与时间"), 12, Sub), T(L("操作"), 12, Sub));
        return PanelOf(Box(Rows("52,40,*,38", top, Box(labels, Back, 8), scroll,
            T(L("排序会同步到本月工时表和 Excel。搜索时暂停排序。"), 12, Sub)), Paper, 16));
    }

    async void RemoveCrew(int index)
    {
        var p = Month.Crew[index];
        if (await Dialog(L("移出本月名单"), V(12, T($"{Month.Year}-{Month.Month:00}   ·   {p.Rank}   {p.Name}", 16, Text, true),
            Note(L("将移除此人本月的工时、备注和事件。保存前会创建历史版本，可从数据管理恢复整份月表。其他月份不变。"))),
            L("确认移除"), () => CrewRoster.Remove(vm, index))) Refresh();
    }
}
