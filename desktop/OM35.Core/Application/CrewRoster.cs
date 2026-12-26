using System.Text.RegularExpressions;

namespace OM35.Core;

/// A roster operation replaces the entire draft after validation, preserving the original for history.
public static class CrewRoster
{
    public static string SheetName(MonthData month, string rank, int editing = -1)
    {
        string root = Regex.Replace(rank, @"[^\p{L}\d]", "");
        if (root.Length == 0) root = "Crew";
        var names = month.Crew.Where((_, i) => i != editing).Select(p => p.Sheet.Trim()).ToHashSet(StringComparer.OrdinalIgnoreCase);
        for (int n = 1; ; n++)
        {
            string suffix = n == 1 ? "" : n.ToString();
            var name = root[..Math.Min(31 - suffix.Length, root.Length)] + suffix;
            if (!names.Contains(name)) return name;
        }
    }

    public static void Save(Workspace workspace, Person person, int index = -1)
    {
        var m = workspace.Month with { Crew = [.. workspace.Month.Crew] };
        if (string.IsNullOrWhiteSpace(person.Sheet))
            person = person with { Sheet = SheetName(m, person.Rank, index) };
        if (index == -1) m.Crew.Add(person);
        else m.Crew[index] = person;
        m.Validate();
        workspace.Commit(m, index == -1 ? m.Crew.Count - 1 : index, index == -1 ? "" : "编辑船员前");
    }

    public static void Move(Workspace workspace, int from, int to)
    {
        if (from == to) return;
        var m = workspace.Month with { Crew = [.. workspace.Month.Crew] };
        var current = workspace.Person!;
        var row = m.Crew[from];
        m.Crew.RemoveAt(from);
        m.Crew.Insert(to, row);
        workspace.Commit(m, m.Crew.IndexOf(current), "调整名单前");
    }

    public static void Remove(Workspace workspace, int index)
    {
        var m = workspace.Month with { Crew = [.. workspace.Month.Crew] };
        if (m.Crew.Count <= 1) throw new InvalidOperationException("已保存的月表至少保留一名船员。");
        m.Crew.RemoveAt(index);
        int selected = workspace.Current.Selected == index
            ? Math.Min(index, m.Crew.Count - 1) : m.Crew.IndexOf(workspace.Person!);
        workspace.Commit(m, selected, "删除船员前");
    }
}
