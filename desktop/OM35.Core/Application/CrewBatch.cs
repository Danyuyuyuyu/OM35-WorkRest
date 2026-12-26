namespace OM35.Core;

public static class CrewBatch
{
    // Name and rank are required. ID and watchkeeping are optional.
    public static MonthData Append(MonthData month, string text)
    {
        if (text.Length > 32768 || string.IsNullOrWhiteSpace(text))
            throw new InvalidDataException("请粘贴船员名单。");
        var rows = text.ReplaceLineEndings("\n").TrimEnd('\n').Split('\n');
        if (rows.Length + month.Crew.Count > 80) throw new InvalidDataException("每月最多 80 名船员。");
        var result = month with { Crew = [.. month.Crew] };
        for (int n = 0; n < rows.Length; n++)
        {
            var fields = rows[n].Split('\t', StringSplitOptions.TrimEntries);
            try
            {
                if (fields.Length is < 2 or > 4 || fields[0].Length == 0 || fields[1].Length == 0)
                    throw new InvalidDataException("每行须含姓名和职位，可另加编号和值班属性。");
                string name = fields[0], rank = fields[1], id = fields.ElementAtOrDefault(2) ?? "";
                if (id.Length == 0 && result.Crew.Any(p => p.CrewId == "" &&
                    p.Name.Equals(name, StringComparison.OrdinalIgnoreCase) && p.Rank.Equals(rank, StringComparison.OrdinalIgnoreCase)))
                    throw new InvalidDataException("同名同职位人员请填写不同编号。");
                bool watch = fields.ElementAtOrDefault(3)?.ToUpperInvariant() switch
                {
                    "" or null => ScheduleMatcher.Find(month.Page1, rank)?.Watchkeeping ?? false,
                    "1" or "Y" or "YES" or "是" or "值班" => true,
                    "0" or "N" or "NO" or "否" or "非值班" => false,
                    _ => throw new InvalidDataException("值班属性请填写是、否、Y 或 N。")
                };
                result.Crew.Add(new Person
                {
                    Name = name,
                    Rank = rank,
                    CrewId = id,
                    Watchkeeper = watch,
                    Sheet = CrewRoster.SheetName(result, rank),
                    EndDay = month.Days
                });
                result.Validate();
            }
            catch (InvalidDataException e) { throw new InvalidDataException($"#{n + 1} · {e.Message}", e); }
        }
        return result;
    }

    public static void Remove(Workspace ws, IReadOnlySet<int> indices)
    {
        var crew = ws.Month.Crew.Where((_, i) => !indices.Contains(i)).ToList();
        if (crew.Count == 0) throw new InvalidOperationException("已保存的月表至少保留一名船员。");
        if (indices.Count == 0 || ws.Month.Crew.Count - crew.Count != indices.Count)
            throw new InvalidDataException("请选择要移除的船员。");
        ws.Commit(ws.Month with { Crew = crew }, Math.Max(0, crew.IndexOf(ws.Person!)), "删除船员前");
    }
}
