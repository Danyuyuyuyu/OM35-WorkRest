namespace OM35.Core;

public sealed record ScheduleChange(int Index, Job Before, Job After);

/// One column updates the chosen mode. A two-column range always means sea, then port.
public static class ScheduleImport
{
    public static IReadOnlyList<ScheduleChange> Preview(IReadOnlyList<Job> jobs, int start, bool port, string raw)
    {
        if (raw.Length is 0 or > 32768) throw new InvalidDataException("请粘贴一列或两列排班。");
        string text = raw.ReplaceLineEndings("\n");
        if (text.EndsWith('\n')) text = text[..^1];
        var rows = text.Split('\n').Select(row => row.Split('\t')).ToArray();
        int width = rows[0].Length;
        if (width > 2 || rows.Any(row => row.Length != width))
            throw new InvalidDataException("每行须为相同的一列或两列。");
        if (start < 0 || start + rows.Length > jobs.Count)
            throw new InvalidDataException("超出岗位表范围，请检查起始岗位和行数。");
        List<ScheduleChange> result = [];
        for (int i = 0; i < rows.Length; i++)
        {
            var old = jobs[start + i];
            try
            {
                string first = Job.Parse(rows[i][0], out _);
                var updated = width == 2 ? old with { Sea = first, Port = Job.Parse(rows[i][1], out _) }
                    : port ? old with { Port = first } : old with { Sea = first };
                result.Add(new(start + i, old, updated));
            }
            catch (FormatException ex)
            {
                throw new FormatException($"#{i + 1} {old.Rank} · {ex.Message}", ex);
            }
        }
        return result;
    }

    public static List<Job> Apply(IReadOnlyList<Job> jobs, IReadOnlyList<ScheduleChange> preview)
    {
        var result = jobs.ToList();
        foreach (var change in preview)
        {
            if (result[change.Index] != change.Before) throw new InvalidOperationException("排班已更新，请重新预览。");
            result[change.Index] = change.After;
        }
        return result;
    }
}
