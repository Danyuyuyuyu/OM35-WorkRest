internal static class WorkflowTests
{
    public static void Run(DirectoryInfo dir)
    {
        using var store = new Store(Path.Combine(dir.FullName, "workflow"));
        var ws = new Workspace(store);
        ws.Open(store.Save(new(Guid.NewGuid(), GridTests.Sample())));
        var initial = ws.Month;
        var next = CrewBatch.Append(initial, "D\tco\tC1\tY\r\nE\tC / O\tC2\nF\tunknown");
        Expect(next.Crew[3].Watchkeeper && next.Crew[4].Watchkeeper && !next.Crew[5].Watchkeeper, "watchkeeping defaults");
        Expect(next.Crew[3].Sheet != next.Crew[4].Sheet && next.Crew[5].EndDay == 29, "sheets and calendar");
        Reject(() => CrewBatch.Append(initial, "D\tco\tC1\nE\tAB\tc1"), "duplicate IDs");
        Reject(() => CrewBatch.Append(initial, "D\tco\nD\tCO"), "ambiguous row");
        Reject(() => CrewBatch.Append(initial, "D\tco\tC1\t?"), "watch syntax");
        Reject(() => CrewBatch.Append(initial, "D\tco\nX"), "incomplete line");
        Expect(initial.Crew.Count == 3, "batch preview never mutates source");
        ws.Commit(next, 3, "批量添加前");
        CrewBatch.Remove(ws, new HashSet<int> { 1, 2 });
        Expect(ws.Person!.Name == "D" && ws.Current.Selected == 1 && ws.Month.Crew.Count == 4, "remove multiple preserves selection");
        Reject(() => CrewBatch.Remove(ws, new HashSet<int> { 0, 1, 2, 3 }), "retain one person");
        var draft = new ScheduleDraft(ws.Month.Page1);
        draft.Update(0, false, "8-10");
        draft.CopyPrevious(1, false);
        draft.SeaToPort(1);
        Expect(draft.Changed == 2 && draft.Items[1].Port == "0800-1000", "two ranks staged");
        Reject(() => draft.Update(1, false, "8-13 10-14"), "invalid draft");
        Expect(draft.Items[1].Sea == "0800-1000" && ws.Month.Page1[1].Sea != "0800-1000", "invalid edit leaves prior draft");
        draft.Reset(0, false);
        Expect(draft.Changed == 1, "reset selected rank");
        ws.Grid.Set(Selection.At(1, 1));
        ws.Grid.Fill('X');
        long rev = ws.Current.Revision;
        ws.Prefill(false, true, [.. draft.Items]);
        Expect(ws.Person!.Marks[0][1] == 'X' && ws.Person.Marks[0][16..20] == "VVVV" &&
            ws.Month.Page1[1].Sea == "0800-1000" && ws.Current.Revision == rev + 1, "save schedule and prefill in one transaction");
        Expect(ws.Month.Crew[^1].Active.All(x => x == '0'), "unmatched crew skipped");
        var prefs = new LocalPreferences(store.Folder);
        prefs.SaveEntry(new(true, false, false, true));
        Expect(new LocalPreferences(store.Folder).LoadEntry() == new EntryPreferences(true, false, false, true), "entry settings");
        Console.WriteLine("Batch roster, schedule drafts, rank aliases, prefill and settings OK");
    }
}
