using Avalonia.Platform.Storage;

namespace OM35.Desktop;

public sealed partial class MainWindow
{
    int archive = 4;
    string[] Sections => [L("船舶资料"), L("船员档案"), L("月表记录"), L("历史版本"), L("备份与恢复"), L("存储位置"), L("录入偏好")];
    int backupType;
    Control DataSide()
    {
        var list = V(4, SideTitle(L("本船数据")));
        for (int i = 0; i < Sections.Length; i++)
        {
            int section = i;
            if (i == 4) list.Children.Add(SideTitle(L("本机数据")));
            list.Children.Add(SideRow(new[] { "ship", "users", "cal", "history", "db", "folder", "gear" }[i], Sections[i], archive == i,
                () => { archive = section; monthFilter = null; Refresh(); }));
        }
        var sheets = store.List();
        return Box(Rows("*,Auto", Scroll(list), Note(English ? $"Local data\n{sheets.Select(s => s.Vessel).Distinct().Count()} ship(s) · {sheets.Count} mo." : $"本机数据库\n{sheets.Select(s => s.Vessel).Distinct().Count()} 艘船舶 · {sheets.Count} 份月表")), Rail, 9);
    }
    Control Data()
    {
        var header = Heading(L("数据管理"), L("本机数据") + "  /  " + Sections[archive], H(Btn(L("导入备份"), Import, "upload"), Btn(L("导出完整备份"), BackupTo, "download", true)));
        if (archive == 6) return Board(header, PreferencesPage());
        if (archive == 4) return Board(header, Backups());
        if (archive == 0) return Board(header, Fleet());
        if (archive == 1) return Board(header, CrewArchive());
        if (archive == 2) return Board(header, Months());
        if (archive == 3) return Board(header, History());
        return Board(header, Box(Note(English ? $"Local folder\n{store.Folder}\n\nBackups and history are unencrypted. Use a trusted device." : $"本机数据目录\n{store.Folder}\n\n备份与历史数据未加密，请在受信任的设备上使用。"), Paper, 20));
    }

    void LoadSheet(SheetInfo info)
    {
        try
        {
            vm.Open(Snapshot(info));
            Navigate(0);
        }
        catch (Exception e) { Warn(e); }
    }

    Control Backups()
    {
        var files = new DirectoryInfo(store.Backups).GetFiles("*.om35bak").OrderByDescending(x => x.LastWriteTime).ToArray();
        var title = files.Length == 0 ? L("尚未创建本机备份") : English ? $"Last backup {files[0].LastWriteTime:MM-dd HH:mm}" : $"上次备份于 {files[0].LastWriteTime:MM 月 dd 日 HH:mm}";
        var text = V(10, H(Icon("db", Accent, 19), T(L("本机备份"), 14, Accent, true)), T(title, 20, Text, true),
            T(English ? $"All vessels and history · Monthly records {store.List().Count}" : $"包含全部船舶的月表和历史记录　·　当前 {store.List().Count} 份月表", 13, Sub),
            H(Btn(L("立即备份"), () => Run(() => store.Backup("手动")), "history", true),
              Btn(L("自动备份设置"), AutoSettings, "gear")));
        var hero = PanelOf(Split("58*,42*", Box(text, Mint, 20), Picture(Night ? "BeaconNight" : "BeaconDay")));
        var list = V(1);
        var controls = H();
        string[] labels = ["全部", "手动", "每日", "每月"];
        for (int i = 0; i < labels.Length; i++)
        {
            int k = i;
            controls.Children.Add(Btn(L(labels[i]), () => { backupType = k; Refresh(); }, active: backupType == i));
        }
        foreach (var f in files.Where(f => backupType == 0 || f.Name.StartsWith(labels[backupType])))
        {
            var row = Split("2*,*,*,*,Auto", H(Icon("db", Accent), T($"{f.LastWriteTime:yyyy-MM-dd　HH:mm:ss}", 14, Text, true)),
                T(L(f.Name.Split('-')[0]) + (English ? "" : "备份")), T(L("全部船舶"), 13, Sub), T($"{f.Length / 1024.0:F1} KB", 13, Sub),
                Btn(L("预览与恢复"), () => Restore(f.FullName), "history", active: true));
            list.Children.Add(Box(row, Paper, 9));
        }
        if (list.Children.Count == 0) list.Children.Add(Box(Note(L("暂无此类备份。可立即备份，或从其他电脑导入 .om35bak 文件。")), null, 20));
        var panel = PanelOf(Rows("Auto,*,Auto", Caption(L("备份记录"), controls), Scroll(Box(list, Paper, 1)),
            Box(T(L("自动备份保留最近 30 份每日记录及 12 份每月记录。手动备份单独保留。"), 12, Sub), Rail, 13)));
        return Rows("Auto,16,*", hero, new Border(), panel);
    }
    async void AutoSettings()
    {
        string path = Path.Combine(store.Folder, "manual-only");
        var enabled = new CheckBox { Content = L("保存月表后自动备份（每日及每月各一次）"), IsChecked = !File.Exists(path) };
        await Dialog(L("自动备份"), enabled, L("保存"), () =>
        {
            if (enabled.IsChecked == true) { if (File.Exists(path)) File.Delete(path); }
            else File.WriteAllText(path, "manual");
        });
    }
    async void BackupTo()
    {
        try
        {
            var path = await SavePath($"OM35_{DateTime.Now:yyyyMMdd-HHmmss}.om35bak", "om35bak");
            if (path == null) return;
            Store.WriteFile(path, store.Export);
            await Dialog(L("备份已导出"), T(path, 14, Sub, false, true));
        }
        catch (Exception e) { Warn(e); }
    }
    async void Import()
    {
        try
        {
            var files = await StorageProvider.OpenFilePickerAsync(new FilePickerOpenOptions
            {
                Title = L("选择完整备份"),
                AllowMultiple = false,
                FileTypeFilter = [new(L("OM35 备份")) { Patterns = ["*.om35bak"] }]
            });
            if (files.FirstOrDefault()?.TryGetLocalPath() is { } path) Restore(path);
        }
        catch (Exception ex) { Warn(ex); }
    }
    async void Restore(string path)
    {
        try
        {
            var info = store.LoadBackup(path);
            var vessels = new ComboBox
            {
                ItemsSource = new[] { L("全部船舶") }.Concat(info.Vessels.Select(v =>
                    $"{v.Name} · {ShortId(v.Id)} · {v.Periods.Length} {L("份月表")}")).ToArray(),
                SelectedIndex = 0,
                HorizontalAlignment = HorizontalAlignment.Stretch
            };
            var summary = T("", 13, Sub, false, true);
            void Preview()
            {
                var selected = vessels.SelectedIndex > 0 ? info.Vessels[vessels.SelectedIndex - 1] : null;
                summary.Text = selected == null
                    ? English ? $"Vessels {info.Ships} · Months {info.Months} · Versions {info.Versions}" : $"{info.Ships} 艘船舶　{info.Months} 份月表　{info.Versions} 个版本"
                    : $"{Period(selected.Periods.Min())} – {Period(selected.Periods.Max())}   /   {L("历史版本")} {selected.Versions}";
            }
            vessels.SelectionChanged += (_, _) => Preview();
            Preview();
            var fields = V(12, T(Path.GetFileName(path), 14, Text, true), Field(L("选择导入范围"), vessels), summary,
                Note(L("保留当前记录，作为新船舶副本追加。重复导入将产生多个副本。")));
            if (info.ConvertedSlots != 0)
                fields.Children.Add(T(English ? $"Backup contains {info.ConvertedSlots} legacy B or ? cells, interpreted as rest." :
                    $"整份备份含 {info.ConvertedSlots} 个旧版 B 或 ? 标记，将按休息处理。", 13, Alert, false, true));
            if (await Dialog(L("备份预览"), fields, L("保留本机并追加"), () =>
                store.LoadBackup(path, info.Digest, vessels.SelectedIndex > 0 ? info.Vessels[vessels.SelectedIndex - 1].Id : null)))
            { page = 3; archive = 2; monthFilter = null; Refresh(); }
        }
        catch (Exception e) { Warn(e); }
    }
}
