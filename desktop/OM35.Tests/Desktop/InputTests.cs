internal static class InputTests
{
    public static void Run(DirectoryInfo dir, string output)
    {
        using var store = new Store(Path.Combine(dir.FullName, "gestures"));
        new LocalPreferences(store.Folder).SaveEntry(new(ConfirmLarge: false));
        var window = new MainWindow(store, true) { Width = 1366, Height = 768 };
        window.Show();
        void Render()
        {
            Dispatcher.UIThread.RunJobs();
            AvaloniaHeadlessPlatform.ForceRenderTimerTick();
        }
        Render();
        var vessel = store.List().Single().Vessel;
        string Row(int day = 1) => store.Read(vessel, 202612)!.Data.Crew[1].Marks[day - 1];
        Point Cell(double day, double slot)
        {
            var grid = window.GetVisualDescendants().OfType<Timesheet>().Single();
            var local = new Point(64 + (slot + .5) * (grid.Bounds.Width - 234) / 48,
                45 + (day - .5) * (grid.Bounds.Height - 45) / 31);
            return grid.TranslatePoint(local, window)!.Value;
        }
        void Drag(Point a, Point b, RawInputModifiers mod = RawInputModifiers.None)
        {
            window.MouseDown(a, MouseButton.Left, mod);
            window.MouseMove(b, mod | RawInputModifiers.LeftMouseButton);
            window.MouseUp(b, MouseButton.Left, mod);
            Render();
        }
        void Press(Key key, RawInputModifiers mod = RawInputModifiers.None)
        {
            window.KeyPress(key, mod, key == Key.Right ? PhysicalKey.ArrowRight : Enum.Parse<PhysicalKey>(key.ToString()), key.ToString().ToLowerInvariant());
            Render();
        }
        const RawInputModifiers ctrl = RawInputModifiers.Control;
        Drag(Cell(1, 0), Cell(1, 1));
        Drag(Cell(3, 3), Cell(3, 4), ctrl);
        using (var frame = window.CaptureRenderedFrame()) frame!.Save(Path.Combine(output, "multiselect.png"));
        Press(Key.X);
        Expect(Row()[..5] == "XX000" && Row(3)[..5] == "000XX", "Ctrl drag and fill");
        Press(Key.Z, ctrl);
        Expect(Row()[..5] == "00000" && Row(3)[..5] == "00000", "multiselect undo");
        Drag(Cell(1, 0), Cell(1, 0));
        Press(Key.V); Press(Key.X);
        Expect(Row()[..3] == "VX0", "auto advance");
        Drag(Cell(1, 0), Cell(1, 1));
        Drag(Cell(1.5, 1.5), Cell(1, 5));
        Expect(Row()[..7] == "VXVXVX0", "drag handle");
        Press(Key.Z, ctrl);
        Drag(Cell(1, 0), Cell(1, 1));
        Press(Key.X, ctrl);
        Drag(Cell(2, 0), Cell(2, 0));
        Press(Key.V, ctrl);
        Expect(Row()[..2] == "00" && Row(2)[..2] == "VX", "native clipboard token cut and paste");
        Press(Key.Z, ctrl);
        Expect(Row()[..2] == "VX" && Row(2)[..2] == "00", "undo clipboard");
        Drag(Cell(2, -2), Cell(3, -2));
        Press(Key.X);
        Expect(Row(2) == new string('X', 48) && Row(3) == Row(2), "date headers");
        Press(Key.Z, ctrl);
        Drag(Cell(-1.5, 0), Cell(-1.5, 2));
        Press(Key.V);
        Expect(Row(31)[..5] == "VVVV0", "hour headers");
        Press(Key.Z, ctrl);
        Drag(Cell(1, 4), Cell(1, 4));
        Press(Key.Right, RawInputModifiers.Shift);
        Press(Key.X);
        Expect(Row()[4..7] == "XX0", "shift extension");
        window.Close();
        Console.WriteLine("Avalonia drag, multiselect, keyboard, headers and clipboard OK");
    }
}
