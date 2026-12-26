using Avalonia.Input.Platform;
using Avalonia.Controls;

internal static class FeatureTests
{
    public static void Run(DirectoryInfo dir, string output)
    {
        using var store = new Store(Path.Combine(dir.FullName, "features"));
        var win = new MainWindow(store, true) { Width = 1366, Height = 768 };
        win.Show();
        void Render(Window window, string? name = null)
        {
            Dispatcher.UIThread.RunJobs();
            AvaloniaHeadlessPlatform.ForceRenderTimerTick();
            if (name == null) return;
            using var frame = window.CaptureRenderedFrame()!;
            frame.Save(Path.Combine(output, name + ".png"));
        }
        void Click(Window window, string label)
        {
            Render(window);
            var button = window.GetVisualDescendants().OfType<Button>().First(b =>
                b.GetVisualDescendants().OfType<TextBlock>().Any(t => t.Text == label));
            var pos = button.TranslatePoint(new Point(button.Bounds.Width / 2, button.Bounds.Height / 2), window)!.Value;
            window.MouseDown(pos, MouseButton.Left);
            window.MouseUp(pos, MouseButton.Left);
            Render(window);
        }
        var vessel = store.List().Single().Vessel;
        Draft Read() => store.Read(vessel, 202612)!;
        var before = Read();
        Click(win, "EN");
        Expect(win.English && win.Title!.Contains("Crew work"), "toggle English");
        for (int i = 0; i < 4; i++)
        {
            win.Navigate(i);
            Render(win, "english" + i);
            var untranslated = win.GetVisualDescendants().OfType<TextBlock>()
                .Where(t => t.Text?.Any(c => c is >= '\u4e00' and <= '\u9fff') == true && t.Text != "中文")
                .Select(t => t.Text).ToArray();
            Expect(untranslated.Length == 0, "English page " + i + " " + string.Join(", ", untranslated));
        }
        win.Navigate(1);
        Click(win, "Event notes");
        Render(win, "coverage-en");
        Expect(!win.GetVisualDescendants().OfType<TextBlock>().Any(t =>
            t.Text != "中文" && t.Text?.Any(c => c is >= '\u4e00' and <= '\u9fff') == true), "English checker coverage notes");
        win.Navigate(3);
        Click(win, "Crew profiles");
        Render(win, "crew-en");
        Click(win, "中文");
        Render(win, "crew");
        Expect(Read().Revision == before.Revision, "language never alters records");
        Click(win, "添加船员");
        var profile = win.OwnedWindows.Single();
        Render(profile, "profile");
        Click(profile, "取消");
        win.Navigate(2);
        Render(win);
        var period = win.GetVisualDescendants().OfType<TextBox>().First();
        period.Text = "07:30";
        win.ToggleLanguage();
        Render(win);
        Expect(win.GetVisualDescendants().OfType<TextBox>().First().Text == "07:30", "language preserves typed shifts");
        win.ToggleLanguage();
        Render(win);
        win.GetVisualDescendants().OfType<TextBox>().First().Text = "08:00";
        Click(win, "粘贴排班");
        var paste = win.OwnedWindows.Single();
        var input = paste.GetVisualDescendants().OfType<TextBox>().Single(t => t.AcceptsReturn);
        input.Text = "8-12\t9-18\n8-12\t8-12 9-11";
        Render(paste);
        Click(paste, "保存排班");
        Expect(Read().Revision == before.Revision && win.OwnedWindows.Any(), "invalid import stays open");
        paste.MouseMove(new Point(20, 40));
        paste.Clipboard!.SetTextAsync("8-12 13-17\t9-18\r\n22-6\t\r\n8-11\t0-4\r\n").GetAwaiter().GetResult();
        Click(paste, "从剪贴板粘贴");
        paste.MouseMove(new Point(20, 40));
        Render(paste, "paste");
        Expect(!paste.GetVisualDescendants().OfType<TextBlock>().Any(t => t.Text?.Contains("重叠") == true), "stale error cleared");
        Click(paste, "保存排班");
        Render(win);
        var after = Read();
        Expect(after.Data.Page1[1].Sea == "2200-0600" && after.Data.Page1[1].Port == "" &&
            after.Data.Crew[1].Active == before.Data.Crew[1].Active, "saved plan keeps hours");
        Expect(store.List(true).Count == 1, "one schedule snapshot");
        win.Navigate(0);
        Click(win, "备注");
        var notes = win.OwnedWindows.Single();
        var picker = notes.GetVisualDescendants().OfType<ComboBox>().First();
        picker.SelectedIndex = 1;
        Render(notes, "notes");
        Click(notes, "保存");
        Expect(Read().Data.Crew[1].Remarks[Read().Data.Crew[1].StartDay] == "IN PORT", "saved phrase applied");
        win.Navigate(3, 0);
        Render(win, "fleet");
        Click(win, "选择月份");
        Render(win, "months");
        Click(win, "历史版本");
        Click(win, "清空工时");
        var clear = win.OwnedWindows.Single();
        Click(clear, "确认清空");
        Render(win, "history");
        Expect(Read().Data.Crew[1].Active.All(c => c == '0'), "clear selected hours");
        Click(win, "对比与恢复");
        var compare = win.OwnedWindows.Single();
        Render(compare, "comparison");
        Click(compare, "恢复");
        Render(win);
        Expect(Read().Data.Crew[1].Active == before.Data.Crew[1].Active, "restore through history dialog");
        win.Navigate(3, 1);
        Click(win, "批量添加");
        var bulk = win.OwnedWindows.Single();
        var roster = bulk.GetVisualDescendants().OfType<TextBox>().Single(t => t.AcceptsReturn);
        roster.Text = "Test A\tCO\tID01\tY\nTest B\tFITTER\tID02\tN";
        Render(bulk, "roster-import");
        Click(bulk, "确认添加");
        Render(win);
        Expect(Read().Data.Crew.Count == 16, "UI batch added");
        Click(win, "批量移除");
        var remove = win.OwnedWindows.Single();
        var targets = remove.GetVisualDescendants().OfType<CheckBox>().TakeLast(2).ToArray();
        foreach (var target in targets) target.IsChecked = true;
        Click(remove, "核对名单");
        Render(win);
        var confirm = win.OwnedWindows.Single();
        Expect(Read().Data.Crew.Count == 16, "defer bulk removal until confirmation");
        Click(confirm, "确认移除");
        Render(win);
        Expect(Read().Data.Crew.Count == 14, "bulk removal");
        win.Navigate(3, 6);
        Render(win, "preferences");
        var settings = win.GetVisualDescendants().OfType<CheckBox>().ToArray();
        settings[1].IsChecked = false;
        Click(win, "保存偏好");
        Expect(!new LocalPreferences(store.Folder).LoadEntry().Advance, "preferences saved");
        win.Navigate(2);
        Render(win);
        TextBox FirstShift() => win.GetVisualDescendants().OfType<TextBox>().First();
        FirstShift().Text = "07:30";
        Click(win, "C/O");
        Render(win, "drafts");
        Click(win, "工时录入");
        var discard = win.OwnedWindows.Single();
        Click(discard, "取消");
        Render(win);
        Expect(Read().Data.Page1[0].Sea.StartsWith("0800"), "leave cancelled, draft not saved");
        Click(win, "MASTER *");
        Expect(FirstShift().Text == "07:30", "draft retained when navigating ranks");
        FirstShift().Focus();
        win.KeyPress(Key.S, RawInputModifiers.Control, PhysicalKey.S, "s");
        Render(win);
        Expect(Read().Data.Page1[0].Sea.StartsWith("0730"), "Ctrl+S stages and saves");
        FirstShift().Text = "07:00";
        Click(win, "预填工时");
        var prefill = win.OwnedWindows.Single();
        prefill.GetVisualDescendants().OfType<CheckBox>().Single().IsChecked = true;
        Render(prefill, "prefill");
        Click(prefill, "取消");
        Render(win);
        Expect(Read().Data.Page1[0].Sea.StartsWith("0730"), "cancelled prefill keeps saved month unchanged");
        Click(win, "工时录入");
        Click(win.OwnedWindows.Single(), "放弃修改");
        Render(win);
        long beforeFill = Read().Revision;
        win.KeyPress(Key.A, RawInputModifiers.Control, PhysicalKey.A, "a");
        Render(win);
        win.KeyPress(Key.X, RawInputModifiers.None, PhysicalKey.X, "x");
        Render(win);
        Click(win.OwnedWindows.Single(), "取消");
        Render(win);
        Expect(Read().Revision == beforeFill, "cancel bulk entry");
        win.Navigate(2);
        Render(win);
        var concurrent = store.Save(Read());
        FirstShift().Text = "07:00";
        FirstShift().Focus();
        win.KeyPress(Key.S, RawInputModifiers.Control, PhysicalKey.S, "s");
        Render(win);
        Click(win.OwnedWindows.Single(), "关闭");
        FirstShift().Text = "06:30";
        Click(win, "C/O");
        Click(win, "MASTER *");
        Expect(FirstShift().Text == "06:30" && Read().Revision == concurrent.Revision, "edit after stale revision rejection");
        Click(win, "工时录入");
        Click(win.OwnedWindows.Single(), "放弃修改");
        Render(win);
        win.Width = 1040; win.Height = 650;
        win.ToggleLanguage();
        Render(win, "minimum-en");
        win.Close();
        var reopened = new MainWindow(store, true);
        Expect(reopened.English, "language retained");
        reopened.Show(); reopened.Close();
        Console.WriteLine("Bilingual UI, crew dialog, schedule preview, validation and note picker OK");
    }
}
