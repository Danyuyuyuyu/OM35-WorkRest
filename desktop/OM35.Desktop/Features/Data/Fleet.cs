namespace OM35.Desktop;

public sealed partial class MainWindow
{
    Guid? monthFilter;
    static string ShortId(Guid id) => id.ToString("N")[..8].ToUpperInvariant();
    static string Period(int period) => $"{period / 100}-{period % 100:00}";

    void ShowFleet()
    {
        Navigate(3, 0);
    }

    Control Fleet()
    {
        var list = V(6);
        var searchBox = Input("", L("按船名或短编号搜索"));
        var fleet = store.List().GroupBy(x => x.Vessel).ToList();
        void Draw()
        {
            list.Children.Clear();
            foreach (var group in fleet)
            {
                var item = group.First();
                if (!group.Any(x => (x.Ship + " " + ShortId(x.Vessel)).Contains(searchBox.Value(), StringComparison.OrdinalIgnoreCase))) continue;
                bool active = item.Vessel == vm.Current.Vessel;
                var names = V(3, T(item.Ship.Length == 0 ? L("未命名船舶") : item.Ship, 15, Text, true),
                    T(ShortId(item.Vessel), 12, Sub));
                names.VerticalAlignment = VerticalAlignment.Center;
                var months = T(English ? $"{group.Count()} months" : $"{group.Count()} 份月表", 13, Sub);
                var actions = H(Btn(L("选择月份"), () => { monthFilter = item.Vessel; archive = 2; Refresh(); }, "cal"),
                    Btn(L("打开最近记录"), () => LoadSheet(item), "arr", active: true));
                list.Children.Add(Box(Split("38,*,100,112,Auto", Icon("ship", active ? Accent : Sub, 22), names, months,
                    T(Period(item.Period), 13, Text, true), actions), active ? Mint : Rail, 12, 7));
            }
            if (list.Children.Count == 0) list.Children.Add(Note(L("当前范围暂无已保存记录。")));
        }
        searchBox.TextChanged += (_, _) => Draw();
        Draw();
        var actions = H(Btn(L("编辑本船资料"), ShipDialog, "edit"), Btn(L("新增船舶"), CreateVessel, "plus", true));
        var current = V(5, T(Month.Ship.Name.Length == 0 ? L("设置船舶") : Month.Ship.Name, 18, Text, true),
            T($"IMO {Month.Ship.Imo}    ·    {ShortId(vm.Current.Vessel)}    ·    {Period(Month.Period)}", 13, Sub));
        return PanelOf(Box(Rows("70,50,*", Split("*,Auto", current, actions), Box(searchBox, null, 6), Scroll(list)), Paper, 16));
    }

    async void CreateVessel()
    {
        var name = Input(); var imo = Input(); var flag = Input();
        var inherit = new CheckBox { Content = L("沿用当前名单和排班"), IsEnabled = Current != null };
        var body = V(10, Field(L("本月船名"), name),
            Split("*,12,*", Field(L("IMO 编号"), imo), new Border(), Field(L("船旗"), flag)), inherit,
            Note(L("新船沿用当前年月，工时、备注及事件清空。未复制名单时，添加第一名船员后才会保存。")));
        if (await Dialog(L("新增船舶"), body, L("创建"), () =>
            vm.CreateVessel(new Ship(name.Value(), imo.Value(), flag.Value()), inherit.IsChecked == true))) Navigate(0);
    }

    async void ChooseMonth()
    {
        var date = Input(Period(Month.Period), "YYYY-MM");
        var roster = new CheckBox { Content = L("沿用当前船员名单"), IsChecked = true };
        var plan = new CheckBox { Content = L("沿用当前岗位排班"), IsChecked = true };
        var body = V(10, Field(L("目标年月"), date), roster, plan,
            Note(L("已有月表直接打开。新月份清空工时、备注和事件，默认整月在船。未沿用排班时使用默认排班。")));
        if (await Dialog(L("切换月份"), body, L("打开"), () =>
        {
            if (!DateOnly.TryParseExact(date.Value() + "-01", "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.None, out var value)) throw new FormatException(L("请填写 2000 至 2100 年的有效月份。"));
            vm.GoToMonth(value.Year, value.Month, roster.IsChecked == true, plan.IsChecked == true);
        })) Navigate(0);
    }

    Control Months()
    {
        var rows = V(5);
        var all = store.List();
        var fleet = all.DistinctBy(s => s.Vessel).ToList();
        var choices = new ComboBox
        {
            ItemsSource = new[] { L("全部船舶") }.Concat(fleet.Select(s => $"{s.Ship}  ·  {ShortId(s.Vessel)}")).ToArray(),
            SelectedIndex = 1 + fleet.FindIndex(x => x.Vessel == monthFilter),
            HorizontalAlignment = HorizontalAlignment.Stretch
        };
        void Draw()
        {
            rows.Children.Clear();
            monthFilter = choices.SelectedIndex <= 0 ? null : fleet[choices.SelectedIndex - 1].Vessel;
            foreach (var row in all.Where(x => monthFilter == null || monthFilter == x.Vessel).OrderByDescending(x => x.Period))
            {
                bool active = row.Vessel == vm.Current.Vessel && row.Period == Month.Period;
                var content = Split("*,100,100,85,160,Auto", T(row.Ship, 14, Text, true), T(ShortId(row.Vessel), 12, Sub),
                    T(Period(row.Period), 14, Accent, true), T(English ? $"{row.Count} crew" : $"{row.Count} 人", 13, Sub),
                    T($"{DateTimeOffset.Parse(row.Saved):yyyy-MM-dd HH:mm}", 13, Sub), T(L("打开月表"), 13, Accent, true));
                rows.Children.Add(ButtonOf(content, () => LoadSheet(row), active ? Mint : Rail, 48));
            }
            if (rows.Children.Count == 0) rows.Children.Add(Note(L("当前范围暂无已保存记录。")));
        }
        choices.SelectionChanged += (_, _) => Draw();
        Draw();
        return PanelOf(Box(Rows("52,*", Box(choices, null, 6), Scroll(rows)), Paper, 16));
    }
}
