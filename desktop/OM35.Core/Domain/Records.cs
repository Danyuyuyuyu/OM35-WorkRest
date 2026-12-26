using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace OM35.Core;

public record Ship(string Name = "", string Imo = "", string Flag = "", string Updated = "");
public record ShipEvent(string Type, int Day, int StartSlot, int EndSlot, string Detail,
    string RestStart = "", string RestEnd = "", string Basis = "", string Reviewer = "", string Conclusion = "")
{
    public static readonly Dictionary<string, (string Chinese, string English)> Types = new()
    {
        ["callout"] = ("召回", "Call-out"),
        ["emergency"] = ("应急", "Emergency"),
        ["drill"] = ("演习", "Drill"),
        ["exception"] = ("协议例外", "Exception"),
        ["clock"] = ("调钟", "Clock change")
    };
}

public sealed record Person
{
    public required string Name { get; init; }
    public required string Rank { get; init; }
    public required string Sheet { get; init; }
    public string CrewId { get; init; } = "";
    public bool Watchkeeper { get; init; }
    public int StartDay { get; init; } = 1;
    public required int EndDay { get; init; }
    public int StartSlot { get; init; }
    public int EndSlot { get; init; } = 48;
    public string[] Marks { get; init; } = Blank();
    public Dictionary<int, string> Remarks { get; init; } = [];
    public List<ShipEvent> Events { get; init; } = [];
    public static string[] Blank() => Enumerable.Repeat(new string('0', 48), 31).ToArray();
    [JsonIgnore] public int First => (StartDay - 1) * 48 + StartSlot;
    [JsonIgnore] public int Stop => (EndDay - 1) * 48 + EndSlot;
    [JsonIgnore] public string Active => string.Concat(Marks)[First..Stop];
    public bool OnBoard(int d, int slot) => (d - 1) * 48 + slot >= First && (d - 1) * 48 + slot < Stop;
    public string Daily(int day) => day < StartDay || day > EndDay ? "" :
        Marks[day - 1][(day == StartDay ? StartSlot : 0)..(day == EndDay ? EndSlot : 48)];
}

public record Job(string Rank, bool Watchkeeping, string Sea, string Port)
{
    public string At(bool port) => port ? Port : Sea;
    public static List<Job> Defaults() => JsonSerializer.Deserialize<List<Job>>(
        typeof(Job).Assembly.GetManifestResourceStream("OM35.Core.Domain.Defaults.json")!, MonthData.Json)!;

    public static int Slot(string s)
    {
        if (!Regex.IsMatch(s.Trim(), @"^([0-9]{1,2}:[0-9]{2}|[0-9]{1,4})$")) throw new FormatException("时间格式无效");
        var t = s.Trim().Replace(":", "");
        if (t.Length is < 1 or > 4 || !t.All(char.IsAsciiDigit)) throw new FormatException("时间应为 08:00 或 0830");
        int n = int.Parse(t) * (t.Length <= 2 ? 100 : 1);
        if (n > 2400 || n % 100 is not (0 or 30)) throw new FormatException("时间须在 00:00 至 24:00 之间，对齐半小时");
        return n / 100 * 2 + n % 100 / 30;
    }
    public static string Time(int s) => $"{s / 2:00}:{s % 2 * 30:00}";
    public static string Parse(string text, out string marks)
    {
        char[] slots = new string('0', 48).ToCharArray();
        var parts = new List<string>();
        foreach (string token in Regex.Split(Regex.Replace(text.Trim(), @"\s*[-–—]\s*", "-"), @"[\s,，;；]+"))
        {
            if (token == "") continue;
            string[] pair = token.Length == 8 && token.All(char.IsAsciiDigit) ? [token[..4], token[4..]] : token.Split('-');
            if (pair.Length != 2 || parts.Count == 12) throw new FormatException("最多 12 个时段，例如 08:00-12:00 13:00-17:00");
            int a = Slot(pair[0]), b = Slot(pair[1]);
            if (a == 48 || a == b) throw new FormatException("时段起止无效");

            for (int j = a; j < (b < a ? b + 48 : b); j++)
            {
                if (slots[j % 48] != '0') throw new FormatException("排班时段重叠");
                slots[j % 48] = 'V';
            }
            parts.Add((Time(a) + "-" + Time(b)).Replace(":", ""));
        }
        marks = new string(slots);
        return string.Join(" ", parts);
    }
    public string Pattern(bool port) { Parse(At(port), out string marks); return marks; }
}

public record MonthData
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { RespectNullableAnnotations = true };
    public required int Month { get; init; }
    public required int Year { get; init; }
    public required Ship Ship { get; set; }
    public List<Job> Page1 { get; init; } = Job.Defaults();
    public List<Person> Crew { get; init; } = [];
    [JsonIgnore] public int Days => DateTime.DaysInMonth(Year, Month);
    [JsonIgnore] public DateTime Date => new(Year, Month, 1);
    [JsonIgnore] public int Period => Year * 100 + Month;
    public MonthData Roll(DateTime d) => this with
    {
        Year = d.Year,
        Month = d.Month,
        Page1 = [.. Page1],
        Crew = [..Crew.Select(c=>c with { Marks=Person.Blank(), Remarks=[],Events=[],StartDay=1,StartSlot=0,
                                           EndDay=DateTime.DaysInMonth(d.Year,d.Month),EndSlot=48 })]
    };
    public string Encode() => JsonSerializer.Serialize(this, Json);
    public static MonthData Decode(string data)
    {
        var m = JsonSerializer.Deserialize<MonthData>(data, Json) ?? throw new InvalidDataException("月表为空");
        m.Validate();
        return m;
    }
    static void CheckEvent(ShipEvent e)
    {
        if (e.Detail.Length > 300 || e.Basis.Length > 150 || e.Reviewer.Length > 40 || e.Conclusion.Length > 200)
            throw new InvalidDataException("事件字段过长，请缩短说明、依据、复核人或复核结论");
        if (e.RestStart == "" && e.RestEnd == "") return;
        const string pattern = "yyyy-MM-dd'T'HH:mm";
        if (!DateTime.TryParseExact(e.RestStart, pattern, null, System.Globalization.DateTimeStyles.None, out var start)
          || !DateTime.TryParseExact(e.RestEnd, pattern, null, System.Globalization.DateTimeStyles.None, out var end)
          || start.Minute % 30 != 0 || end.Minute % 30 != 0 || start >= end)
            throw new InvalidDataException("补休起止时间需成对填写，按半小时对齐，且结束晚于开始");
    }
    public void Validate()
    {
        if (Year is < 2000 or > 2100 || Month is < 1 or > 12 || Crew.Count > 80 || Page1.Count != 20)
            throw new InvalidDataException("年月、岗位或船员人数无效");
        if (Ship.Name.Length > 60 || Ship.Imo.Length > 24 || Ship.Flag.Length > 40) throw new InvalidDataException("船舶信息过长");
        if (Ship.Updated != "" && !DateOnly.TryParseExact(Ship.Updated, "yyyy-MM-dd", out _)) throw new InvalidDataException("排班表日期无效");
        var jobs = Job.Defaults();
        for (int index = 0; index < jobs.Count; index++)
        {
            var row = Page1[index];
            if (jobs[index].Rank != row.Rank || jobs[index].Watchkeeping != row.Watchkeeping ||
               Job.Parse(row.Sea, out _) != row.Sea || Job.Parse(row.Port, out _) != row.Port)
                throw new InvalidDataException("排班数据格式无效");
        }
        HashSet<string> names = new(StringComparer.OrdinalIgnoreCase) { "PAGE 1", "PAGE 3" };
        HashSet<string> ids = new(StringComparer.OrdinalIgnoreCase);
        foreach (var c in Crew)
        {
            if (string.IsNullOrWhiteSpace(c.Name) || c.Name.Length > 40 || string.IsNullOrWhiteSpace(c.Rank) || c.Rank.Length > 24)
                throw new InvalidDataException("请检查船员姓名和职位");
            if (c.Sheet.Length is < 1 or > 31 || Regex.IsMatch(c.Sheet, @"^(__|')|'$|[\[\]:*?/\\\p{Cc}]") ||
               !names.Add(c.Sheet.Trim()) || c.Sheet.Trim().Length == 0)
                throw new InvalidDataException($"工作表名重复或无效：{c.Sheet}");
            if (c.CrewId.Length > 40) throw new InvalidDataException("船员编号过长");
            if (c.CrewId != "" && !ids.Add(c.CrewId)) throw new InvalidDataException("船员编号重复");
            if (c.StartDay < 1 || c.StartDay > Days || c.EndDay < 1 || c.EndDay > Days || c.StartSlot is < 0 or > 47 || c.EndSlot is < 1 or > 48 || c.Stop <= c.First)
                throw new InvalidDataException("请核对上下船的日期和时间");
            if (c.Marks.Length != 31 || c.Marks.Any(x => x.Length != 48 || x.AsSpan().ContainsAnyExcept('V', 'X', '0')))
                throw new InvalidDataException("工时数据无效");
            if (c.Remarks.Any(p => p.Key < 1 || p.Key > Days || p.Value.Length > 500) || c.Events.Count > 100 ||
                c.Events.Any(e => !ShipEvent.Types.ContainsKey(e.Type) || e.Day < 1 || e.Day > Days ||
                    e.StartSlot < 0 || e.EndSlot > 48 || e.EndSlot <= e.StartSlot || string.IsNullOrWhiteSpace(e.Detail)))
                throw new InvalidDataException("备注或事件格式无效");
            foreach (var e in c.Events) CheckEvent(e);
        }
    }
}
