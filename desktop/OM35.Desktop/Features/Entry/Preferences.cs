namespace OM35.Desktop;

public sealed partial class MainWindow
{
    EntryPreferences options;
    Control PreferencesPage()
    {
        var view = new CheckBox { Content = L("启动时使用时间条视图"), IsChecked = options.Bars };
        var advance = new CheckBox { Content = L("单格输入 V、X、B 后自动右移"), IsChecked = options.Advance };
        var weekends = new CheckBox { Content = L("突出显示周末"), IsChecked = options.Weekends };
        var confirm = new CheckBox { Content = L("手动填写或清除至少 48 格时先确认"), IsChecked = options.ConfirmLarge };
        var status = T("", 13, Accent, true);
        var save = Btn(L("保存偏好"), () =>
        {
            try
            {
                var next = new EntryPreferences(view.IsChecked == true, advance.IsChecked == true,
                    weekends.IsChecked == true, confirm.IsChecked == true);
                preferences.SaveEntry(next);
                options = next;
                bars = next.Bars;
                status.Text = L("已保存到本机");
            }
            catch (Exception e) { Warn(e); }
        }, "save", true);
        foreach (var box in new[] { view, advance, weekends, confirm })
            box.IsCheckedChanged += (_, _) => status.Text = "";
        var content = V(13, T(L("录入偏好"), 19, Text, true), view, advance, weekends, confirm,
            Note(L("适用于本机当前数据目录内的所有船舶。演示模式单独保存。")), H(save, status));
        return PanelOf(Scroll(Box(content, Paper, 24)));
    }
}
