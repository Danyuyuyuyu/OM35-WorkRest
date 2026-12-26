internal static class GridTests
{
    sealed class MemoryStore : IMonthStore
    {
        public Draft? Read(Guid vessel, int period, long historyId = 0) => null;
        public Draft Save(Draft draft, string reason = "")
        {
            draft.Data.Validate();
            return draft with { Revision = draft.Revision + 1 };
        }
    }

    internal static MonthData Sample() => new()
    {
        Ship = new("Test"),
        Year = 2024,
        Month = 2,
        Crew = [
            new Person { Name = "A", Sheet = "A", Rank = "AB", EndDay = 29, Remarks = new() { [1] = "keep" },
                Events = [new("drill", 1, 0, 1, "test")] },
            new Person { Name = "B", Sheet = "B", Rank = "AB2", EndDay = 29 },
            new Person { Name = "C", Sheet = "C", Rank = "AB3", StartDay = 2, StartSlot = 24, EndDay = 4, EndSlot = 8 }
        ]
    };

    public static void Run()
    {
        var store = new MemoryStore();
        var ws = new Workspace(store);
        var grid = ws.Grid;
        void Reset(int index = 0) => ws.Open(store.Save(new(Guid.NewGuid(), Sample(), 0, index)));
        string Row(int i, int day = 1) => ws.Month.Crew[i].Marks[day - 1];
        Reset(2);
        grid.SelectAll();
        Expect(grid.SlotCount == 80, "partial service period");
        grid.Set(new(2, 0, 3, 28), new(3, 26, 4, 47));
        Expect(grid.SlotCount == 53 && grid.Days.SequenceEqual([2, 3]), "overlapping rectangles count only on board");
        Reject(() => grid.Copy(), "copy multiple");
        grid.Fill('V');
        Expect(Row(2, 2)[23..30] == "0VVVVV0" && Row(2, 3) == new string('V', 48) && Row(2, 4)[26] == '0', "service clipping");
        ws.Undo();
        Expect(ws.Person!.Active.All(x => x == '0'), "one-step multiselect");
        grid.Set(Selection.At(3, 0), Selection.At(4, 7));
        Reject(() => grid.Paste("V\tX"), "last paste invalid");
        Expect(Row(2, 3)[0] == '0', "no partial write");
        grid.Set(Selection.At(3, 0), Selection.At(4, 6));
        grid.Paste("V\tX");
        Expect(Row(2, 3)[..2] == "VX" && Row(2, 4)[6..8] == "VX", "multi paste");

        Reset();
        grid.Paste("V\r\n\r\n");
        Expect(grid.Active.Height == 2 && Row(0, 2)[0] == '0', "retain trailing blank row");
        grid.Set(Selection.At(1, 4));
        grid.Paste("V\tX");
        grid.Extend(1, 1);
        Expect(Row(0)[1..6] == "XVXVX", "backwards fill");
        grid.Extend(4, 4);
        Expect(Row(0, 4)[1..6] == "XVXVX", "vertical fill");
        ws.Undo();
        Expect(Row(0, 4)[1..6] == "00000", "undo drag");
        grid.Set(new Selection(1, 0, 2, 47));
        grid.FillSchedule(false, true);
        var pattern = ws.Month.Page1.Single(x => x.Rank == "AB1").Pattern(false);
        Expect(Row(0, 2) == pattern && Row(0)[1] == 'X' && ws.Person!.Remarks[1] == "keep" &&
            ws.Person.Remarks[2] == "AT SEA", "schedule alias, overtime and blank notes");
        grid.FillNotes("bulk", false);
        Expect(ws.Person!.Remarks[1] == "bulk" && ws.Person.Events.Count == 1, "notes leave events");
        ws.Undo(); ws.Undo();
        Expect(ws.Person!.Remarks.Count == 1 && ws.Person.Remarks[1] == "keep" && Row(0)[1..6] == "XVXVX", "undo hours and notes");
        Reject(() => grid.Paste("V\nV\tX"), "ragged input");
        Reject(() => grid.Paste("bad"), "malformed text");

        Reset();
        grid.Paste("V\tX");
        var cut = grid.Copy(true);
        grid.Set(Selection.At(1, 1));
        grid.Paste(cut.Text, cut.Token);
        Expect(Row(0)[..3] == "0VX", "overlap clear first");
        ws.Undo();
        grid.Set(new Selection(1, 0, 1, 1));
        cut = grid.Copy(true);
        ws.Select(1);
        grid.Set(Selection.At(1, 47));
        Reject(() => grid.Paste(cut.Text, cut.Token), "out of bounds");
        Expect(Row(0)[..2] == "VX" && grid.Source == cut, "failed paste keeps cut");
        grid.Set(Selection.At(1, 0));
        long rev = ws.Current.Revision;
        grid.Paste(cut.Text, cut.Token);
        Expect(ws.Current.Revision == rev + 1 && grid.Source == null && Row(0)[..2] == "00" && Row(1)[..2] == "VX", "one save per move");
        Expect(ws.Month.Crew[0].Remarks.Count == 1 && ws.Month.Crew[0].Events.Count == 1 && ws.Person!.Events.Count == 0, "only marks move");
        Expect(ws.Checks[0].Person == ws.Month.Crew[0] && ws.Checks[1].Person == ws.Month.Crew[1], "both checks refreshed");
        grid.Fill('V');
        ws.Select(0);
        Reject(ws.Undo, "linked conflict");
        ws.Select(1); ws.Undo(); ws.Select(0); ws.Undo();
        Expect(Row(0)[..2] == "VX" && Row(1)[..2] == "00", "linked undo from source");
        ws.Select(1); ws.Redo();
        Expect(Row(0)[..2] == "00" && Row(1)[..2] == "VX", "redo from destination");
        ws.Undo(); grid.Fill('X'); ws.Select(0); ws.Redo();
        Expect(Row(0)[..2] == "VX" && Row(1)[..2] == "X0", "redo branch invalidated");
        cut = grid.Copy(true);
        grid.Set(Selection.At(1, 5));
        grid.Paste(cut.Text, "external");
        Expect(Row(0)[0] == 'V' && Row(0)[5] == 'V' && grid.Source == null, "same external text never clears source");
        grid.Copy(true);
        grid.Fill('X');
        Expect(grid.Source == null, "source edit cancels pending cut");
        grid.Copy(true);
        ws.ChangeMonth(1);
        Expect(grid.Source == null, "new month cancels pending cut");

        // Eviction of an old shared step must also invalidate the other side of that move.
        Reset();
        grid.Fill('V');
        cut = grid.Copy(true);
        ws.Select(1);
        grid.Paste(cut.Text, cut.Token);
        for (int i = 0; i < 100; i++) grid.Fill(i % 2 == 0 ? 'X' : '0');
        ws.Select(0);
        ws.Undo();
        Expect(Row(0)[0] == '0' && Row(1)[0] == '0', "expired link cannot restore old source");
        ws.Select(1);
        for (int i = 0; i < 101; i++) ws.Undo();
        Expect(Row(1)[0] == 'V', "last 100 edits retained");
        Console.WriteLine("Selection, drag fill, linked moves, history pruning and batch notes OK");
    }
}
