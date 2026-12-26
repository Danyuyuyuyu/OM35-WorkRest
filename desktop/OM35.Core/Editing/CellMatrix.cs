namespace OM35.Core;

/// Tab-delimited exchange. Strip just the terminator so a final blank row is preserved.
internal sealed class CellMatrix(string[] rows)
{
    public static string Read(Person person, Selection range)
    {
        if (!range.Complete(person)) throw new InvalidDataException("请只复制在船期间的完整矩形。");
        return string.Join("\r\n", Enumerable.Range(range.Top, range.Height)
            .Select(day => string.Join("\t", person.Marks[day - 1].Substring(range.Left, range.Width).ToCharArray())));
    }

    public static CellMatrix Parse(string raw)
    {
        if (raw.Length == 0 || raw.Length > 16384) throw new InvalidDataException("剪贴板为空或内容过大。");
        string text = raw.Replace("\r\n", "\n").Replace('\r', '\n');
        if (text.EndsWith('\n')) text = text[..^1];
        var rows = text.Split('\n').Select(x => new string(x.Split('\t').Select(token =>
            token.Trim().ToUpperInvariant() switch
            {
                "V" => 'V',
                "X" => 'X',
                "0" or "B" or "" => '0',
                _ => throw new FormatException("工时仅支持 V、X、B、0 或空白。")
            }).ToArray())).ToArray();
        if (rows.Length > 31 || rows[0].Length > 48 || rows.Any(row => row.Length != rows[0].Length))
            throw new InvalidDataException("请复制最多 31 行、48 列的矩形区域。");
        return new(rows);
    }

    public Selection Target(Person person, Selection area)
    {
        int w = rows[0].Length, h = rows.Length;
        var target = area.Single ? new Selection(area.Top, area.Left, area.Top + h - 1, area.Left + w - 1) : area;
        if (!target.Complete(person)) throw new InvalidDataException("粘贴会超出当天或在船时段，未做修改。");
        if (target.Width % w != 0 || target.Height % h != 0)
            throw new InvalidDataException("请点选粘贴起点，或选择原区域大小的整数倍。");
        return target;
    }

    public void Write(string[] marks, Selection area)
    {
        for (int day = area.Top; day <= area.Bottom; day++)
        {
            var old = marks[day - 1];
            var pattern = rows[(day - area.Top) % rows.Length];
            var part = string.Concat(Enumerable.Repeat(pattern, area.Width / pattern.Length));
            marks[day - 1] = old[..area.Left] + part + old[(area.Right + 1)..];
        }
    }
}
