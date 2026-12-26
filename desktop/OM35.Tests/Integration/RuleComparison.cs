internal static class RuleComparison
{
    public static void Run(string output)
    {
        var oracle = Path.Combine(output, "cases.jsonl");
        if (File.Exists(oracle))
        {
            int cases = 0;
            using var results = new StreamWriter(Path.Combine(output, "results.jsonl"));
            foreach (string line in File.ReadLines(oracle))
            {
                var states = JsonSerializer.Deserialize<MonthData?[]>(line, MonthData.Json)!;
                var m = states[0]!;
                var checkedMonth = m.Crew.Select(c => Checker.Check(m, c, states[1], states[2])).Select(check => new
                {
                    check.Previous,
                    check.Next,
                    check.Notes,
                    check.MinRest24,
                    check.MinRest7d,
                    check.MinLongestRest24,
                    check.MaxRestGap,
                    findings = check.Findings.Select(f => new
                    {
                        rule = f.Code,
                        f.Day,
                        f.Actual,
                        f.Limit,
                        start = f.Start.ToString("yyyy-MM-dd'T'HH:mm"),
                        end = f.End.ToString("yyyy-MM-dd'T'HH:mm"),
                        spans = f.RestPeriods.Select(x => new[] { x.Start.ToString("yyyy-MM-dd'T'HH:mm"), x.End.ToString("yyyy-MM-dd'T'HH:mm") })
                    })
                });
                results.WriteLine(JsonSerializer.Serialize(checkedMonth, MonthData.Json)); cases++;
            }
            Console.WriteLine($"Calculated {cases} reference months");
        }
    }
}
