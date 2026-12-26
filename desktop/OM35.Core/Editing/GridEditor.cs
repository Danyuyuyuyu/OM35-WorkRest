namespace OM35.Core;

public sealed record GridCopy(int Index, Selection Area, string Text, bool Cut, string Token);

/// All cell mutations are staged on cloned rows. Workspace owns persistence and undo.
public sealed class GridEditor
{
    readonly Workspace workspace;
    internal GridEditor(Workspace workspace) => this.workspace = workspace;
    Person Person => workspace.Person ?? throw new InvalidOperationException("请先添加船员。");
    int Index => workspace.Current.Selected;
    public IReadOnlyList<Selection> Areas { get; private set; } = [Selection.At(1, 0)];
    public Selection Active => Areas[^1];
    public GridCopy? Source { get; private set; }
    public bool CanCopy => Areas.Count == 1 && Active.Complete(Person);

    public void Set(params Selection[] areas)
    {
        if (areas.Length == 0 || areas.Any(r => r.Top < 1 || r.Bottom > workspace.Month.Days ||
            r.Left < 0 || r.Right >= 48 || r.Width <= 0 || r.Height <= 0))
            throw new InvalidDataException("选区超出本月范围。");
        Areas = Array.AsReadOnly(areas.ToArray());
        workspace.Highlight = null;
    }

    public void SelectAll() => Set(new Selection(Person.StartDay, 0, Person.EndDay, 47));

    // One bit per half-hour. Off-board cells are excluded even for entire rows/columns.
    IEnumerable<(int Day, ulong Mask)> SelectedRows(Selection? target = null)
    {
        var p = Person;
        ulong[] masks = new ulong[32];
        foreach (var r in target is { } area ? new[] { area } : Areas)
        {
            for (int day = Math.Max(r.Top, p.StartDay); day <= Math.Min(r.Bottom, p.EndDay); day++)
            {
                int start = Math.Max(r.Left, day == p.StartDay ? p.StartSlot : 0);
                int end = Math.Min(r.Right + 1, day == p.EndDay ? p.EndSlot : 48);
                if (start < end) masks[day] |= ((1UL << (end - start)) - 1) << start;
            }
        }
        for (int day = 1; day <= p.EndDay; day++)
            if (masks[day] != 0) yield return (day, masks[day]);
    }

    public int SlotCount => SelectedRows().Sum(row => System.Numerics.BitOperations.PopCount(row.Mask));
    public int[] Days => SelectedRows().Select(x => x.Day).ToArray();

    void Change(Func<int, int, char, char>? mark, string? note = null, bool blankOnly = false, Selection? target = null)
    {
        var p = Person;
        var updated = p with { Marks = [.. p.Marks], Remarks = new(p.Remarks) };
        int count = 0;
        foreach (var (day, mask) in SelectedRows(target))
        {
            count += System.Numerics.BitOperations.PopCount(mask);
            if (mark != null)
            {
                var row = p.Marks[day - 1].ToCharArray();
                for (int slot = 0; slot < 48; slot++)
                    if ((mask & (1UL << slot)) != 0) row[slot] = mark(day, slot, row[slot]);
                updated.Marks[day - 1] = new string(row);
            }
            if (note == null || (blankOnly && !string.IsNullOrEmpty(p.Remarks.GetValueOrDefault(day)))) continue;
            if (note.Length == 0) updated.Remarks.Remove(day);
            else updated.Remarks[day] = note;
        }
        if (count == 0) throw new InvalidOperationException("请先选择在船时段。");
        workspace.Edit(new() { [Index] = updated }, count >= 48 ? "批量修改前" : "");
    }

    public void Fill(char mark, bool advance = false)
    {
        if (mark is not ('V' or 'X' or '0')) throw new InvalidDataException("工时标记无效。");
        Change((_, _, _) => mark);
        if (advance && Areas.Count == 1 && Active.Single && Active.Left < 47 && Person.OnBoard(Active.Top, Active.Left + 1))
            Set(Selection.At(Active.Top, Active.Left + 1));
    }

    public void FillSchedule(bool port, bool syncNote)
    {
        var job = workspace.Schedule(Person) ?? throw new InvalidOperationException("未匹配到排班岗位。");
        var pattern = job.Pattern(port);
        Change((_, slot, old) => old == 'X' ? old : pattern[slot], syncNote ? (port ? "IN PORT" : "AT SEA") : null, true);
    }

    public void FillNotes(string value, bool blankOnly) => Change(null, value, blankOnly);

    public void Extend(int day, int slot)
    {
        if (!CanCopy) throw new InvalidOperationException("请先框选在船时段内的单个矩形。");
        var source = Active;
        var target = source.Extend(Math.Clamp(day, 1, workspace.Month.Days), Math.Clamp(slot, 0, 47));
        if (target == source) return;
        static int Cycle(int n, int length) => (n % length + length) % length;
        var original = Person.Marks;
        Change((d, s, _) => original[source.Top - 1 + Cycle(d - source.Top, source.Height)]
            [source.Left + Cycle(s - source.Left, source.Width)], target: target);
        Set(target);
    }

    public GridCopy Copy(bool cut = false)
    {
        if (!CanCopy) throw new InvalidDataException("复制或剪切需选择在船时段内的单个完整矩形。");
        return Source = new(Index, Active, CellMatrix.Read(Person, Active), cut, Guid.NewGuid().ToString("N"));
    }

    public void CancelCopy() => Source = null;
    internal void ValidateSource()
    {
        if (Source is { } item && CellMatrix.Read(workspace.Month.Crew[item.Index], item.Area) != item.Text)
            CancelCopy();
    }

    public void Paste(string raw, string? token = null)
    {
        var matrix = CellMatrix.Parse(raw);
        var targets = Areas.Select(r => matrix.Target(Person, r)).ToArray();
        ValidateSource();
        bool own = Source is { } source && token == source.Token && raw.ReplaceLineEndings() == source.Text.ReplaceLineEndings();
        var changes = new Dictionary<int, Person> { [Index] = Person with { Marks = [.. Person.Marks] } };
        if (own && Source is { Cut: true } item)
        {
            if (item.Index != Index)
            {
                var other = workspace.Month.Crew[item.Index];
                changes[item.Index] = other with { Marks = [.. other.Marks] };
            }
            // Clear before writing, including when the destination overlaps the source.
            new CellMatrix(["0"]).Write(changes[item.Index].Marks, item.Area);
        }
        foreach (var area in targets) matrix.Write(changes[Index].Marks, area);
        workspace.Edit(changes, "粘贴前");
        if (!own || Source?.Cut == true) CancelCopy();
        Set(targets);
    }
}
