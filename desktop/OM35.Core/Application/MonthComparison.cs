namespace OM35.Core;

public sealed record CrewDifference(Person? Current, Person? Snapshot, int Slots, int[] Days,
    bool Profile, bool Notes, bool Events, bool Moved);

public sealed record MonthComparison(bool VesselChanged, string[] Ranks, List<CrewDifference> People)
{
    // Prefer stable crew IDs. Without an ID, compare the same worksheet and show profile changes.
    static string Key(Person p) => p.CrewId.Length > 0 ? "id:" + p.CrewId : "sheet:" + p.Sheet;

    public static MonthComparison Compare(MonthData current, MonthData snapshot)
    {
        var ranks = current.Page1.Zip(snapshot.Page1).Where(x => x.First != x.Second)
            .Select(x => x.First.Rank).ToArray();
        var changes = new List<CrewDifference>();
        var lookup = snapshot.Crew.ToDictionary(Key, StringComparer.OrdinalIgnoreCase);
        foreach (var p in current.Crew)
        {
            if (!lookup.Remove(Key(p), out var q))
            {
                changes.Add(new(p, null, 0, [], false, false, false, false));
                continue;
            }
            int slots = 0;
            List<int> days = [];
            for (int day = 0; day < p.Marks.Length; day++)
            {
                if (p.Marks[day] == q.Marks[day]) continue;
                days.Add(day + 1);
                slots += p.Marks[day].Zip(q.Marks[day]).Count(pair => pair.First != pair.Second);
            }
            bool notes = p.Remarks.Count != q.Remarks.Count || p.Remarks.Any(x => q.Remarks.GetValueOrDefault(x.Key) != x.Value);
            bool events = !p.Events.SequenceEqual(q.Events);
            bool profile = (p with { Marks = q.Marks, Remarks = q.Remarks, Events = q.Events }) != q;
            bool moved = current.Crew.IndexOf(p) != snapshot.Crew.IndexOf(q);
            if (profile || moved || notes || events || slots > 0)
                changes.Add(new(p, q, slots, [.. days], profile, notes, events, moved));
        }
        foreach (var q in lookup.Values) changes.Add(new(null, q, 0, [], false, false, false, false));
        return new(current.Ship != snapshot.Ship, ranks, changes);
    }
}
