internal static class StorageTests
{
    public static void Run(DirectoryInfo dir, string output)
    {
        TestStalePaste(dir);
        var demo = App.Demo();
        var vessel = Guid.NewGuid();
        using var store = new Store(dir.FullName);
        var first = store.Save(new(vessel, demo, 0, 1));
        var ws = new Workspace(store);
        ws.Open(first);
        Expect(ws.Issues.Count == 14 && ws.Checks.Count(c => c.Findings.Count > 0) == 4, "demo results");
        Expect(ws.Issues.First().Actual == 5.5, "demo R4");
        ws.Grid.Set(new Selection(1, 8, 2, 9));
        ws.Grid.Fill('X');
        Expect(ws.Person!.Marks[0][8..10] == "XX", "fill");
        Reject(() => store.Save(first), "stale write");
        ws.Undo();
        Expect(ws.Person!.Marks[0][8..10] == "VV", "undo");
        ws.Redo();
        Expect(ws.Person!.Marks[0][8..10] == "XX", "redo");
        ws.Grid.Paste("V\tX");
        Expect(ws.Person!.Marks[1][8..10] == "VX", "tile");
        Reject(() => ws.Grid.Paste("X\tX\tV"), "bad paste");
        Expect(ws.Person!.Marks[1][8..10] == "VX", "atomic paste");
        ws.Prefill(false, true);
        Expect(ws.Person!.Marks[1][9] == 'X', "keep overtime");
        ws.ChangeMonth(1);
        Expect(ws.Month.Year == 2027 && ws.Month.Month == 1 && ws.Person!.Active.All(c => c == '0'), "new month");
        ws.Grid.Fill('V');
        Expect(ws.Checks[1].Previous, "cross month");
        ws.ChangeMonth(-1);
        Expect(ws.Checks[1].Next && ws.Month.Crew.Count == 14, "reload");
        Expect(store.List(true).Count == 2, "versions");
        Expect(Directory.GetFiles(store.Backups).Length == 2, "daily monthly");
        var backup = Path.Combine(output, "test.om35bak");
        Store.WriteFile(backup, store.Export);
        var info = store.LoadBackup(backup);
        Expect(info.Months == 2 && info.Ships == 1 && info.Versions == 2, "preview");
        Reject(() => store.LoadBackup(backup, "wrong"), "digest");
        Expect(store.List().Count == 2, "rollback");
        store.LoadBackup(backup, info.Digest);
        Expect(store.List().Count == 4 && store.List(true).Count == 4, "append");
        Store.WriteFile(Path.Combine(output, "demo.xlsx"), s => Workbook.Write(demo, s));
        Console.WriteLine("Grid edits, history, SQLite, backups, export OK");
        string oldBackup = Path.Combine(output, "v212.om35bak");
        if (File.Exists(oldBackup))
        {
            using var older = new Store(Path.Combine(dir.FullName, "migrated"));
            var preview = older.LoadBackup(oldBackup);
            older.LoadBackup(oldBackup, preview.Digest);
            var sample = older.Read(older.List().Single().Vessel, 202612)!;
            Expect(sample.Selected == 1 && sample.Data.Encode() == demo.Encode(), "v2 → v3 payload");
            Console.WriteLine("v2 → v3 month and selection OK");
        }
    }

    static void TestStalePaste(DirectoryInfo dir)
    {
        using var store = new Store(Path.Combine(dir.FullName, "stale"));
        var ws = new Workspace(store);
        ws.Open(store.Save(new(Guid.NewGuid(), GridTests.Sample())));
        ws.Grid.Fill('X');
        var cut = ws.Grid.Copy(true);
        ws.Select(1);
        var stale = ws.Current;
        store.Save(stale);
        Reject(() => ws.Grid.Paste(cut.Text, cut.Token), "revision failure");
        Expect(ws.Current == stale && ws.Grid.Source == cut && ws.Month.Crew[0].Marks[0][0] == 'X' &&
            ws.Month.Crew[1].Marks[0][0] == '0', "failed save never moves");
        ws.Undo();
        Expect(ws.Current == stale, "no phantom history");
    }
}
