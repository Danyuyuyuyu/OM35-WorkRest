using System.Reflection;
using Avalonia.Styling;
using Avalonia.Threading;

namespace OM35.Desktop;

public sealed partial class MainWindow : Window
{
    readonly Store store;
    readonly Workspace vm;
    readonly LocalPreferences preferences;
    readonly bool demo;
    int page;
    string[] Tabs => [L("工时录入"), L("违规复核"), L("排班管理"), L("数据管理")];
    MonthData Month => vm.Month;
    Person? Current => vm.Person;
    bool Narrow { get; set; }
    double Side => Narrow ? 190 : 224;
    public MainWindow(Store db, bool demoMode = false)
    {
        store = db; demo = demoMode; vm = new(store);
        preferences = new(store.Folder);
        options = preferences.LoadEntry();
        bars = options.Bars;
        English = preferences.English;
        version = typeof(App).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion.Split('+')[0];

        Width = 1500; Height = 950; MinWidth = 1040; MinHeight = 650;
        WindowStartupLocation = WindowStartupLocation.CenterScreen;
        FontFamily = Font;
        var latest = store.List().FirstOrDefault();
        if (latest != null) vm.Open(store.Read(latest.Vessel, latest.Period)!);
        else if (demo) vm.Open(store.Save(new Draft(Guid.NewGuid(), App.Demo(), 0, 1)));
        else NewShip();
        if (demo && Current?.OnBoard(8, 8) == true) vm.Grid.Set(new Selection(8, 8, 8, 15));
        Night = File.Exists(Path.Combine(store.Folder, "night"));
        KeyDown += Keys;
        AddHandler(KeyDownEvent, PlanKeys, Avalonia.Interactivity.RoutingStrategies.Tunnel);
        Closing += ConfirmClosing;
        SizeChanged += (_, e) =>
        {
            bool narrow = e.NewSize.Width < 1400;
            if (Narrow == narrow) return;
            Narrow = narrow;
            Refresh();
        };
        Refresh();
    }

    void NewShip()
    {
        var now = DateTime.Today;
        vm.Open(new Draft(Guid.NewGuid(), new MonthData { Year = now.Year, Month = now.Month, Ship = new Ship() }));
    }
    public async void Navigate(int index, int dataSection = 4)
    {
        if (index != page && PlanDirty() && !await AllowDiscard()) return;
        page = index; rule = 0; selected = null; archive = dataSection; monthFilter = null; search = "";
        Refresh();
    }
    public void ToggleTheme()
    {
        Night = !Night;
        string path = Path.Combine(store.Folder, "night");
        if (Night) File.WriteAllText(path, "dark");
        else if (File.Exists(path)) File.Delete(path);
        Refresh();
    }
    void Run(Action work, bool focus = false)
    {
        try { work(); Refresh(focus); }
        catch (Exception e) { Warn(e); }
    }
    async void Warn(Exception e) => await Dialog(L("未能完成操作"), T(Message(e), 14, Alert, false, true));
    void Refresh(bool focus = false)
    {
        Title = $"OM 35   ·   {L("船员工时与休息记录")}    {version}" + (demo ? "   /   " + L("演示数据") : "");
        RequestedThemeVariant = Night ? ThemeVariant.Dark : ThemeVariant.Light;
        Background = Paper; Foreground = Text;
        table = null;
        if (page != 2) ResetPlanEditor();
        var body = page switch { 0 => Entry(), 1 => Review(), 2 => Plan(), _ => Data() };
        var rail = Rows("Auto,*", ShipHeader(), page switch { 0 => Roster(), 1 => ReviewSide(), 2 => PlanSide(), _ => DataSide() });
        var panel = Split($"{Side},*", Box(rail, Rail), body);
        Content = Rows("60,*,32", Top(), panel, Footer());
        if (focus) Dispatcher.UIThread.Post(() => table?.Focus());
    }
    Control Top()
    {
        var logo = Picture("Brand"); logo.Width = 36; logo.Height = 36;
        var brand = Box(H(logo, T("OM 35", 22, Brushes.White, true), T("3.0", 12, Ink("#A8C0D4"))), null, 14);
        var nav = H(); nav.Spacing = 0;
        for (int i = 0; i < 4; i++)
        {
            int target = i;
            var color = page == i ? Brushes.White : Ink("#C1D1DF");
            var label = H(Icon(new[] { "entry", "check", "cal", "db" }[i], page == i ? Ink("#69E1CD") : color, 18),
                T(Tabs[i], Narrow ? 14 : 15, color, true));
            if (i == 1) label.Children.Add(Box(T(vm.Issues.Count.ToString(), 12, Brushes.White), Ink("#365069"), 4, 5));
            var button = ButtonOf(label, () => Navigate(target), page == i ? Ink("#1D3B52") : null, 60);
            button.Padding = new Thickness(Narrow ? 10 : 20, 0);
            button.CornerRadius = new CornerRadius(0);
            if (page == i) { button.BorderBrush = Ink("#5AE1CA"); button.BorderThickness = new Thickness(0, 0, 0, 3); }
            nav.Children.Add(button);
        }
        var exporter = Btn(L("导出 Excel"), ExportExcel, "download");
        exporter.Background = Ink("#65DFC8");
        exporter.Content = H(Icon("download", Ink("#0B3740")), T(L("导出 Excel"), 14, Ink("#0B3740"), true));
        exporter.IsEnabled = Current != null;
        var language = ButtonOf(T(English ? "中文" : "EN", 13, Brushes.White, true), () => Run(ToggleLanguage));
        ToolTip.SetTip(language, English ? "切换到中文" : "Switch to English");
        var tools = H(language, Small(Night ? "sun" : "moon", L("切换深浅色"), () => Run(ToggleTheme), Brushes.White),
            Small("gear", L("船舶设置"), ShipDialog, Brushes.White), exporter);
        tools.Margin = new Thickness(0, 0, 16, 0);
        return Box(Split($"{Side},*,Auto", brand, nav, tools), Nav);
    }
    Control ShipHeader()
    {
        var name = Month.Ship.Name.Length == 0 ? L("设置船舶") : Month.Ship.Name;
        var bg = Picture(Night ? "ShipNight" : "ShipDay");
        var header = Box(V(3, Split("*,20", T(name, 16, Text, true), Icon("down")), T("IMO " + (Month.Ship.Imo == "" ? "—" : Month.Ship.Imo), 12, Sub)), null, 14);
        header.VerticalAlignment = VerticalAlignment.Top;
        var container = new Grid { Children = { bg, header } };
        var b = ButtonOf(container, ShowFleet, null, Narrow ? 116 : 138);
        b.Padding = new Thickness(0); b.VerticalContentAlignment = VerticalAlignment.Stretch;
        return b;
    }
    Control Footer()
    {
        string status = store.BackupWarning != null ? L("已保存 · 自动备份失败") : vm.Current.Revision == 0 ? L("新月表 · 尚未保存") : L("已自动保存");
        var left = H(Icon(store.BackupWarning == null ? "ok" : "alert", store.BackupWarning == null ? Accent : Alert, 15), T(status, 12, store.BackupWarning == null ? Accent : Alert), Divider(), T(demo ? L("演示数据 · 独立保存") : L("本机离线"), 12, Sub));
        left.Margin = new Thickness(12, 0, 0, 0);
        var right = H(T(page switch
        {
            0 when vm.Grid.Source is { } clip => English ? $"{(clip.Cut ? "Cut pending" : "Copied")} · {Month.Crew[clip.Index].Name}  {clip.Area.Top}  {Job.Time(clip.Area.Left)} · Esc" : $"{(clip.Cut ? L("待剪切") : L("已复制"))} · {Month.Crew[clip.Index].Name}　{clip.Area.Top} 日 {Job.Time(clip.Area.Left)} 起　·　Esc 取消",
            0 => L("每格 30 分钟　·　在船时段内，空白计为休息"),
            1 => L("仅检查完整窗口　·　跨月提示不可直接相加"),
            2 => L("排班计划不参与实际工时检查"),
            _ => L("本机数据未加密，请妥善保管")
        }, 12, Sub), Divider(),
            ButtonOf(H(Icon("check", Alert, 15), T(English ? $"Findings · {vm.Issues.Count}" : $"全船复核　{vm.Issues.Count} 项提示", 12, Alert)), () => Navigate(1), null, 29));
        return Box(Split("*,Auto", left, right), Back, 1);
    }
}
