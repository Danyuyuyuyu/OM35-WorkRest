using System.Globalization;

namespace OM35.Core;

public record RestPeriod(DateTime Start, DateTime End)
{
    public double Hours => (End - Start).TotalHours;
}
public record Finding(string Sheet, int Rule, DateTime Start, DateTime End, int Day,
                      double Actual, double Limit, RestPeriod[] RestPeriods)
{
    public string Code => $"R{Rule}";
    public string Label => $"{Start:MM-dd HH:mm} → {End:MM-dd HH:mm}";
}
public record CheckResult(Person Person, List<Finding> Findings, List<string> Notes,
    bool Previous, bool Next, double? MinRest24, double? MinRest7d, double? MinLongestRest24, double? MaxRestGap);

// LR-2025.04/2.5. Keep the same anchors, half-open spans, daily reduction
// and ties as app/checker.py. Neighboring months belong to the same vessel ID.
public static class Checker
{
    public static readonly string[] Titles = ["", "24 小时休息不足", "7 天休息不足", "两段休息合计不足", "连续休息不足", "休息间隔过长"];
    public static readonly string[] Descriptions = ["","每半小时滚动检查 24 小时，休息合计至少 10 小时。",
        "每半小时滚动检查 168 小时，休息合计至少 77 小时。",
        "复工后 24 小时内，总休息达到 10 小时时，最长两段合计须达到 10 小时。",
        "复工后 24 小时内，至少一段连续休息达到 6 小时。",
        "两段相邻休息之间的间隔不得超过 14 小时。"];
    static readonly double[] Limits = [0, 10, 77, 10, 6, 14];

    static string Identity(Person p) => p.CrewId.Length > 0 ? "id:" + p.CrewId.ToUpperInvariant() :
        "name:" + string.Join(" ", p.Name.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)).ToUpperInvariant();

    static bool Touches(Person p, MonthData m, bool left) => left ? p.First == 0 : p.Stop == m.Days * 48;

    public static CheckResult Check(MonthData m, Person p, MonthData? previous = null, MonthData? next = null)
    {
        List<string> notes = [];
        string Adjacent(MonthData? month, bool left)
        {
            if (!Touches(p, m, left)) return "";
            string label = left ? "上月" : "下月";
            string key = Identity(p);
            var matches = month?.Crew.Where(c => Identity(c) == key).ToList();
            if (month == null || month.Date != m.Date.AddMonths(left ? -1 : 1) ||
               m.Crew.Count(c => Identity(c) == key) != 1 || matches?.Count != 1)
            {
                notes.Add(label + "无同船同人记录或身份不唯一");
                return "";
            }
            if (!Touches(matches[0], month, !left))
            {
                notes.Add(label + "记录不连续");
                return "";
            }
            string marks = matches[0].Active;
            if (marks.Length < 335) notes.Add(label + "有效记录不足七天，仅检查完整窗口");
            return marks;
        }
        var before = Adjacent(previous, true);
        var after = Adjacent(next, false);
        EventNotes(m, p, notes);
        string full = before + p.Active + after;
        int left = before.Length, right = full.Length - after.Length;
        DateTime origin = m.Date.AddMinutes((p.First - left) * 30);
        DateTime Moment(int index) => origin.AddMinutes(index * 30);
        var prefix = new int[full.Length + 1];
        List<(int From, int To)> spans = [];
        for (int n = 0; n < full.Length; n++)
        {
            prefix[n + 1] = prefix[n] + (full[n] == '0' ? 1 : 0);
            if (full[n] != '0') continue;
            if (n == 0 || full[n - 1] != '0') spans.Add((n, n + 1));
            else spans[^1] = (spans[^1].From, n + 1);
        }
        RestPeriod[] Clipped(int t) => spans.Where(s => s.From < t + 48 && s.To > t)
            .Select(s => new RestPeriod(Moment(Math.Max(s.From, t)), Moment(Math.Min(s.To, t + 48)))).ToArray();

        var best = new Dictionary<(int Rule, DateTime Date), (int Start, double Hours)>();
        List<Finding> rows = [];
        void Keep(int rule, int t, double value)
        {
            var key = (rule, Moment(t).Date);
            if (!best.TryGetValue(key, out var old) || old.Hours > value) best[key] = (t, value);
        }
        void Add(int rule, int from, int to, double actual, RestPeriod[] periods) =>
            rows.Add(new(p.Sheet, rule, Moment(from), Moment(to), Moment(Math.Max(left, from)).Day, actual, Limits[rule], periods));
        foreach (int width in new[] { 48, 336 })
        {
            for (int t = Math.Max(0, left - width + 1); t < right && t + width <= full.Length; t++)
            {
                double hours = (prefix[t + width] - prefix[t]) / 2.0;
                Keep(width == 48 ? 1 : 2, t, hours);
                if (width != 48 || full[t] == '0' || (hours > 0 && t > 0 && full[t - 1] != '0')) continue;
                var lengths = Clipped(t).Select(r => r.Hours).OrderDescending().ToArray();
                Keep(4, t, lengths.FirstOrDefault());
                if (hours >= 10) Keep(3, t, lengths.Take(2).Sum());
            }
        }
        foreach (var ((rule, _), (t, hours)) in best)
            if (hours < Limits[rule]) Add(rule, t, t + (rule == 2 ? 336 : 48), hours, rule is 3 or 4 ? Clipped(t) : []);
        List<double> gaps = [];
        for (int j = 1; j < spans.Count; j++)
        {
            int a = spans[j - 1].To, b = spans[j].From;
            if (b <= left || a >= right) continue;
            double gap = (b - a) / 2.0;
            gaps.Add(gap);
            if (gap > Limits[5]) Add(5, a, b, gap, []);
        }
        double? Min(int rule) => best.Where(x => x.Key.Rule == rule).Select(x => (double?)x.Value.Hours).Min();
        if (Min(2) == null) notes.Add("资料不足以形成完整 7 天窗口");
        if (Min(1) == null) notes.Add("资料不足以形成完整 24 小时窗口");
        return new(p, rows.OrderBy(r => r.Start.Date).ThenBy(r => r.Rule).ThenBy(r => r.Start).ToList(),
            notes, left != 0, after.Length != 0, Min(1), Min(2), Min(4), gaps.Count == 0 ? null : gaps.Max());
    }

    static void EventNotes(MonthData month, Person person, List<string> notes)
    {
        var marks = string.Concat(person.Marks);
        int Offset(string s) => (int)((DateTime.ParseExact(s, "yyyy-MM-dd'T'HH:mm", CultureInfo.InvariantCulture) - month.Date).TotalMinutes / 30);
        foreach (var e in person.Events)
        {
            string label = $"{e.Day} 日 {Job.Time(e.StartSlot)} {ShipEvent.Types[e.Type].Chinese}";
            int a = (e.Day - 1) * 48 + e.StartSlot, b = (e.Day - 1) * 48 + e.EndSlot;
            if (a < person.First || b > person.Stop) { notes.Add(label + "超出记录期，未导出该事件"); continue; }
            List<string> issues = [];
            bool called = e.Type is "callout" or "emergency";
            if (called && marks[a..b].Contains('0')) issues.Add("与工时不符");
            if (!string.IsNullOrEmpty(e.RestStart))
            {
                int start = Offset(e.RestStart), stop = Offset(e.RestEnd);
                if (start < b) issues.Add("补休早于事件结束");
                if (start < person.First || stop > person.Stop) issues.Add("补休超出本月记录期，须另行核实");
                else if (marks[start..stop].Trim('0').Length > 0) issues.Add("补休与休息记录不符");
            }
            else if (called) issues.Add("待核对补休");
            if (e.Type == "exception" && e.Basis == "") issues.Add("缺少协议或批准依据");
            if (e.Type == "clock") issues.Add("调钟须人工复算");
            if (e.Conclusion == "" || e.Reviewer == "") issues.Add("待复核");
            if (issues.Count > 0) notes.Add(label + "，" + string.Join("、", issues));
        }
    }
}
