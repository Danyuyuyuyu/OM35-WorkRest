namespace OM35.Core;

public sealed partial class Workspace
{
    readonly IMonthStore store;
    readonly EditHistory history = new();
    public GridEditor Grid { get; }

    public Workspace(IMonthStore store)
    {
        this.store = store;
        Grid = new(this);
    }

    public Draft Current { get; private set; } = null!;
    public MonthData Month => Current.Data;
    public Person? Person => Month.Crew.ElementAtOrDefault(Current.Selected);
    public List<CheckResult> Checks { get; private set; } = [];
    public List<Finding> Issues => Checks.SelectMany(x => x.Findings).OrderBy(x => x.Start).ToList();
    public Finding? Highlight { get; set; }
    MonthData? previous, next;

    public void Open(Draft draft)
    {
        var before = draft.Data.Date.AddMonths(-1);
        var after = draft.Data.Date.AddMonths(1);
        previous = store.Read(draft.Vessel, before.Year * 100 + before.Month)?.Data;
        next = store.Read(draft.Vessel, after.Year * 100 + after.Month)?.Data;
        Current = draft;
        history.Clear();
        Grid.CancelCopy();
        Checks = Month.Crew.Select(p => Checker.Check(Month, p, previous, next)).ToList();
        Select(draft.Selected);
    }
    public void Select(int index)
    {
        Current = Current with { Selected = index };
        Grid.Set(Person is { } p ? Selection.At(p.StartDay, p.StartSlot) : Selection.At(1, 0));
        Highlight = null;
    }
    public void Jump(Finding f)
    {
        Select(Month.Crew.FindIndex(p => p.Sheet == f.Sheet));
        int a = Math.Max(Person!.First, (int)(f.Start - Month.Date).TotalMinutes / 30);
        Grid.Set(Selection.At(a / 48 + 1, a % 48));
        Highlight = f;
    }
    public void ChangeMonth(int offset)
    {
        DateTime to = Month.Date.AddMonths(offset);
        if (to.Year is < 2000 or > 2100) return;
        GoToMonth(to.Year, to.Month);
    }
    public void Commit(MonthData month, int index, string reason = "")
    {
        var saved = store.Save(Current with { Data = month, Selected = index }, reason);
        Open(saved);
    }
    public void EditNotes(Dictionary<int, string> remarks, List<ShipEvent> events) =>
        Edit(new() { [Current.Selected] = Person! with { Remarks = remarks, Events = events } });

    internal void Edit(Dictionary<int, Person> changes, string reason = "")
    {
        var before = changes.Keys.ToDictionary(i => i, i => Month.Crew[i]);
        if (changes.All(pair => Unchanged(before[pair.Key], pair.Value))) return;
        SaveChanges(changes, reason);
        history.Record(before, changes);
    }

    static bool Unchanged(Person a, Person b) => a.Marks.SequenceEqual(b.Marks) &&
        a.Events.SequenceEqual(b.Events) && a.Remarks.Count == b.Remarks.Count &&
        a.Remarks.All(pair => b.Remarks.GetValueOrDefault(pair.Key) == pair.Value);

    public void Undo() => history.Restore(Current.Selected, false, changes => SaveChanges(changes, ""));
    public void Redo() => history.Restore(Current.Selected, true, changes => SaveChanges(changes, ""));

    // Publish the new month, checks and history only after a successful database transaction.
    void SaveChanges(Dictionary<int, Person> changes, string reason)
    {
        var month = Month with { Crew = [.. Month.Crew] };
        foreach (var (index, person) in changes) month.Crew[index] = person;
        var checks = changes.ToDictionary(x => x.Key, x => Checker.Check(month, x.Value, previous, next));
        Current = store.Save(Current with { Data = month }, reason);
        foreach (var (index, result) in checks) Checks[index] = result;
        Grid.ValidateSource();
        Highlight = null;
    }

    internal Job? Schedule(Person person) => ScheduleMatcher.Find(Month.Page1, person.Rank);

    public void Prefill(bool port, bool all, List<Job>? jobs = null)
    {
        var month = Month with { Crew = [.. Month.Crew] };
        if (jobs != null && !jobs.SequenceEqual(Month.Page1))
            month = month with { Page1 = [.. jobs], Ship = Month.Ship with { Updated = DateTime.Today.ToString("yyyy-MM-dd") } };
        int count = 0;
        for (int i = 0; i < month.Crew.Count; i++)
        {
            if (!all && i != Current.Selected) continue;
            var p = month.Crew[i];
            var job = ScheduleMatcher.Find(month.Page1, p.Rank);
            if (job == null) continue;
            count++;
            var row = job.Pattern(port);
            string[] marks = [.. p.Marks];
            for (int d = p.StartDay; d <= p.EndDay; d++)
                marks[d - 1] = new string(p.Marks[d - 1].Select((c, t) => c == 'X' || !p.OnBoard(d, t) ? c : row[t]).ToArray());
            month.Crew[i] = p with { Marks = marks };
        }
        if (count == 0) throw new InvalidOperationException("未匹配到排班岗位");
        Commit(month, Current.Selected, "预填前");
    }
}
