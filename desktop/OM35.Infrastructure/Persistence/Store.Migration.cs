using System.Text.Json;
using OM35.Core;

namespace OM35.Infrastructure;

public sealed partial class Store
{
    // As in v2.12 migrations, B and ? in older monthly records both become rest.
    // Only the decoded copy changes. The checksum still covers the original bytes.
    static MonthData DecodeBackupMonth(JsonElement payload, ref long converted)
    {
        int version = payload.TryGetProperty("recordVersion", out var number) ? number.GetInt32() : 1;
        if (version is < 1 or > 3) throw new InvalidDataException("未知记录版本");
        if (version == 3) return MonthData.Decode(payload.GetRawText());
        var data = payload.Deserialize<MonthData>(MonthData.Json) ?? throw new InvalidDataException("月表为空");
        foreach (var person in data.Crew)
        {
            for (int d = 0; d < person.Marks.Length; d++)
            {
                var row = person.Marks[d];
                converted += row.Count(c => c is 'B' or '?');
                person.Marks[d] = row.Replace('B', '0').Replace('?', '0');
            }
        }
        data.Validate();
        return data;
    }
}
