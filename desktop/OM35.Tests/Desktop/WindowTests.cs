internal static class WindowTests
{
    public static void Run(DirectoryInfo dir, string output)
    {
        using var uiStore = new Store(Path.Combine(dir.FullName, "ui"));
        var win = new MainWindow(uiStore, true) { Width = 1600, Height = 1000 };
        win.Show();
        void Frame(string name)
        {
            Dispatcher.UIThread.RunJobs();
            AvaloniaHeadlessPlatform.ForceRenderTimerTick();
            using var bmp = win.CaptureRenderedFrame() ?? throw new Exception("no frame");
            bmp.Save(Path.Combine(output, name + ".png"));
        }
        Frame("light");
        var table = win.GetVisualDescendants().OfType<Timesheet>().Single();
        var pos = table.TranslatePoint(new Point(70, 52), win)!.Value;
        win.MouseDown(pos, MouseButton.Left); win.MouseUp(pos, MouseButton.Left);
        win.KeyPress(Key.X, RawInputModifiers.None, PhysicalKey.X, "x");
        Expect(uiStore.Read(uiStore.List()[0].Vessel, 202612)!.Data.Crew[1].Marks[0][0] == 'X', "native pointer and keyboard");
        win.KeyPress(Key.Z, RawInputModifiers.Control, PhysicalKey.Z, "z");
        win.ToggleTheme(); Frame("dark"); win.ToggleTheme();
        for (int i = 1; i < 4; i++) { win.Navigate(i); Frame("page" + i); }
        win.Width = 1366; win.Height = 768;
        for (int i = 0; i < 4; i++) { win.Navigate(i); Frame("compact" + i); }
        win.Width = 1040; win.Height = 650; win.Navigate(0); Frame("minimum");
        win.Close();
        using var blank = new Store(Path.Combine(dir.FullName, "blank"));
        var empty = new MainWindow(blank);
        empty.Show(); Dispatcher.UIThread.RunJobs();
        for (int i = 0; i < 4; i++) { empty.Navigate(i); Dispatcher.UIThread.RunJobs(); }
        empty.Close();
        Expect(blank.List().Count == 0, "no sample in production");
        Console.WriteLine("Avalonia native controls and 10 frames OK");
    }
}
