internal static class ManagementTests
{
    public static void Run(DirectoryInfo dir)
    {
        using var store = new Store(Path.Combine(dir.FullName, "management"));
        var ws = new Workspace(store);
        var id = Guid.NewGuid();
        ws.Open(store.Save(new(id, GridTests.Sample(), Selected: 1)));
        CrewRoster.Move(ws, 0, 2);
        Expect(ws.Current.Selected == 0 && ws.Person!.Name == "B" && ws.Month.Crew[2].Remarks[1] == "keep", "preserve selection and data on move");
        CrewRoster.Save(ws, new Person { Name = "D", Rank = "A", Sheet = "", CrewId = "D-1", EndDay = 29 });
        Expect(ws.Person!.Sheet == "A2" && ws.Month.Crew.Count == 4, "unique default sheet");
        var before = ws.Current;
        Reject(() => CrewRoster.Save(ws, ws.Month.Crew[0] with { CrewId = "d-1" }, 0), "duplicate ID");
        Expect(ws.Current == before, "duplicate ID leaves database unchanged");
        CrewRoster.Save(ws, ws.Month.Crew[2] with { Name = "Edited", CrewId = "crew-1" }, 2);
        Expect(ws.Person!.Remarks[1] == "keep" && ws.Person.Events.Single().Type == "drill", "edit profile preserves events");
        CrewRoster.Remove(ws, 2);
        var snapshot = store.List(true)[0];
        var restored = store.Read(id, ws.Month.Period, snapshot.Id)!;
        Expect(snapshot.Reason == "删除船员前" && restored.Data.Crew[2].CrewId == "crew-1" &&
            store.Read(id, ws.Month.Period)!.Data.Crew.Count == 3, "atomic removal and snapshot");
        ws.Commit(restored.Data, restored.Selected, "恢复前");
        Expect(ws.Person!.Name == "Edited" && ws.Person.Remarks[1] == "keep", "restore removed profile");
        while (ws.Month.Crew.Count > 1) CrewRoster.Remove(ws, 0);
        Reject(() => CrewRoster.Remove(ws, 0), "cannot remove last crew member");

        var prefs = new LocalPreferences(store.Folder);
        prefs.SavePhrases([" A ", "AT SEA", "A", "演习", ""]);
        Expect(new LocalPreferences(store.Folder).LoadPhrases().SequenceEqual(["A", "AT SEA", "演习"]), "saved phrases normalized");
        Reject(() => prefs.SavePhrases(Enumerable.Range(0, 31).Select(i => i.ToString())), "too many phrases");
        Reject(() => prefs.SavePhrases([new string('X', 501)]), "oversize phrase");
        Expect(prefs.LoadPhrases().Length == 3, "invalid phrase list kept previous version");
        prefs.SavePhrases([]);
        Expect(prefs.LoadPhrases().Length == 0, "explicitly clear library");

        var jobs = Job.Defaults();
        var changes = ScheduleImport.Preview(jobs, 1, true, "22-6\r\n\r\n");
        var revised = ScheduleImport.Apply(jobs, changes);
        Expect(revised[1].Sea == jobs[1].Sea && revised[1].Port == "2200-0600" && revised[2].Port == "" &&
            jobs[2].Port.Length > 0, "one-column import and trailing blank row");
        Reject(() => ScheduleImport.Apply(revised, changes), "stale preview");
        Reject(() => ScheduleImport.Preview(jobs, 19, false, "8-12\n8-12"), "too many rows");
        Reject(() => ScheduleImport.Preview(jobs, 0, false, "8-12\t9-17\n8-11"), "uneven columns");
        Reject(() => ScheduleImport.Preview(jobs, 0, false, "8-12\t9-17\t9-13"), "extra column");
        Reject(() => ScheduleImport.Preview(jobs, 0, false, "8-12\n8-12 11-18"), "overlap");
        Console.WriteLine("Crew changes, snapshots, schedule import and saved note limits OK");
    }
}
