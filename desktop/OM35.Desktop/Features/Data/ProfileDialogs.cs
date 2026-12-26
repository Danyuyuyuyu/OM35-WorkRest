namespace OM35.Desktop;

public sealed partial class MainWindow
{
    async void ShipDialog()
    {
        if (PlanDirty()) { Warn(new InvalidOperationException(L("请先保存排班或按 Esc 放弃修改。"))); return; }
        var ship = Month.Ship;
        var name = Input(ship.Name); var imo = Input(ship.Imo); var flag = Input(ship.Flag);
        var date = Input(ship.Updated, "YYYY-MM-DD");
        if (await Dialog(L("船舶设置"), V(12, Field(L("本月船名"), name), Field(L("IMO 编号"), imo), Field(L("船旗"), flag),
            Field(L("排班表更新日"), date), Note(L("在数据管理中切换记录或新增船舶。船舶改名不会改变其他月份。"))), L("保存"), () =>
            {
                if (name.Value() == "") throw new FormatException(L("请填写船名"));
                if (date.Value() != "" && !DateOnly.TryParseExact(date.Value(), "yyyy-MM-dd", out _)) throw new FormatException(L("请按 YYYY-MM-DD 填写日期"));
                var next = Month with { Ship = new(name.Value(), imo.Value(), flag.Value(), date.Value()) };
                next.Validate();
                if (Current == null) Month.Ship = next.Ship;
                else vm.Commit(next, vm.Current.Selected);
            })) Refresh();
    }
    async void CrewDialog(bool edit, int? target = null)
    {
        int index = edit ? target ?? vm.Current.Selected : -1;
        var p = edit ? Month.Crew[index] : null;
        var crewId = Input(p?.CrewId ?? "", L("可选，跨月保持一致"));
        var another = new CheckBox { Content = L("保存后继续添加"), IsVisible = !edit };
        var name = Input(p?.Name ?? ""); var rank = Input(p?.Rank ?? "", L("例如 C/O、AB1"));
        var sheet = Input(p?.Sheet ?? "", L("留空按职位生成"));
        var watch = new CheckBox { Content = L("值班人员"), IsChecked = p?.Watchkeeper ?? false };
        var first = Input((p?.StartDay ?? 1).ToString()); var last = Input((p?.EndDay ?? Month.Days).ToString());
        var begin = Input(Job.Time(p?.StartSlot ?? 0)); var stop = Input(Job.Time(p?.EndSlot ?? 48));
        var form = V(9, Split("*,14,*", Field(L("姓名"), name), new Border(), Field(L("职位"), rank)),
            Split("*,14,*", Field(L("船员编号"), crewId), new Border(), Field(L("Excel 工作表名"), sheet)), watch,
            Split("*,14,*", Field(L("起始日"), first), new Border(), Field(L("上船时间"), begin)),
            Split("*,14,*", Field(L("截止日"), last), new Border(), Field(L("截止时间（不含）"), stop)),
            Note(L("跨月优先按编号匹配，无编号时按唯一姓名匹配。缩短在船范围会保留范围外的原有标记。")), another);
        if (await Dialog(edit ? L("编辑船员") : L("添加船员"), form, L("保存"), () =>
        {
            var revised = (p ?? new Person { Name = "", Rank = "", Sheet = "", EndDay = Month.Days }) with
            {
                Name = name.Value(),
                Rank = rank.Value(),
                Sheet = sheet.Value(),
                CrewId = crewId.Value(),
                Watchkeeper = watch.IsChecked == true,
                StartDay = int.Parse(first.Value()),
                EndDay = int.Parse(last.Value()),
                StartSlot = Job.Slot(begin.Value()),
                EndSlot = Job.Slot(stop.Value())
            };
            CrewRoster.Save(vm, revised, index);
        }))
        {
            search = "";
            Refresh(true);
            if (!edit && another.IsChecked == true) CrewDialog(false);
        }
    }
}
