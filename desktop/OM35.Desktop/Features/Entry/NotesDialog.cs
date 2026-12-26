namespace OM35.Desktop;

public sealed partial class MainWindow
{
    async void Notes(int day)
    {
        var person = Current!;
        var note = Input(person.Remarks.GetValueOrDefault(day, ""), L("每日备注"));
        note.AcceptsReturn = true; note.Height = 72; note.MaxLength = 500;
        var events = new List<ShipEvent>(person.Events);
        var existing = V(4);
        void Draw()
        {
            existing.Children.Clear();
            foreach (var e in events.Where(x => x.Day == day))
                existing.Children.Add(Split("*,35", T($"{(English ? ShipEvent.Types[e.Type].English : ShipEvent.Types[e.Type].Chinese)} {Job.Time(e.StartSlot)}–{Job.Time(e.EndSlot)}　{e.Detail}", 13, Sub, false, true),
                    Small("trash", L("移除此事件"), () => { events.Remove(e); Draw(); })));
        }
        Draw();
        var kind = new ComboBox
        {
            ItemsSource = ShipEvent.Types.Values.Select(v => English ? v.English : v.Chinese).ToArray(),
            SelectedIndex = 0,
            HorizontalAlignment = HorizontalAlignment.Stretch
        };
        var detail = Input("", L("留空则只保存备注"));
        var from = Input(Job.Time(vm.Grid.Active.Left)); var to = Input(Job.Time(vm.Grid.Active.Right + 1));
        var restStart = Input("", "YYYY-MM-DD HH:MM"); var restEnd = Input("", "YYYY-MM-DD HH:MM");
        var reviewer = Input(); var result = Input(); var basis = Input();
        var fields = V(9, PhrasePicker(note), Field(L("当日备注"), note), existing, T(L("新增事件"), 14, Text, true), kind,
            Split("*,14,*", Field(L("起始时间"), from), new Border(), Field(L("截止时间"), to)), Field(L("事件说明"), detail),
            Split("*,12,*", Field(L("补休开始"), restStart), new Border(), Field(L("补休结束"), restEnd)), Field(L("依据"), basis), Field(L("复核人"), reviewer), Field(L("复核结论"), result), Note(L("登记事件不会改写工时或解除提示。跨夜事件请按日期拆分。")));
        if (await Dialog(English ? $"{person.Name}  {Month.Month:00}-{day:00}" : $"{person.Name}　{Month.Month} 月 {day} 日", fields, L("保存"), () =>
        {
            var remarks = new Dictionary<int, string>(person.Remarks);
            if (note.Value() == "") remarks.Remove(day); else remarks[day] = note.Value();
            List<ShipEvent> updated = [.. events];
            if (detail.Value() != "") updated.Add(new(ShipEvent.Types.Keys.ElementAt(kind.SelectedIndex), day,
                Job.Slot(from.Value()), Job.Slot(to.Value()), detail.Value(), RestStart: restStart.Value().Replace(" ", "T"),
                RestEnd: restEnd.Value().Replace(" ", "T"), Basis: basis.Value(), Reviewer: reviewer.Value(), Conclusion: result.Value()));
            vm.EditNotes(remarks, updated);
        })) Refresh(true);
    }
}
