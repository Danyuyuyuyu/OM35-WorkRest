using System.IO.Compression;
using System.Xml.Linq;
using System.Globalization;

using OM35.Core;

namespace OM35.Infrastructure;

/// Modify the scrubbed three-sheet OM35 template without starting Excel.
public static class Workbook
{
    static readonly XNamespace S = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    static readonly XNamespace R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    public static void Write(MonthData month, Stream output)
    {
        month.Validate();
        if (month.Crew.Count == 0) throw new InvalidOperationException("请先添加船员");
        using var template = typeof(Workbook).Assembly.GetManifestResourceStream("OM35.Infrastructure.Excel.template.xlsx")!;
        using var input = new ZipArchive(template, ZipArchiveMode.Read);
        using var dest = new ZipArchive(output, ZipArchiveMode.Create, true);
        const string book = "xl/workbook.xml", rels = "xl/_rels/workbook.xml.rels", types = "[Content_Types].xml",
            first = "xl/worksheets/sheet1.xml", master = "xl/worksheets/sheet2.xml", draw = "xl/drawings/drawing1.xml",
            masterRels = "xl/worksheets/_rels/sheet2.xml.rels";
        XElement Load(string path)
        {
            using var file = input.GetEntry(path)!.Open();
            return XElement.Load(file, LoadOptions.PreserveWhitespace);
        }
        void Put(string path, XElement xml)
        {
            using var stream = dest.CreateEntry(path, CompressionLevel.Fastest).Open();
            xml.Save(stream, SaveOptions.DisableFormatting);
        }
        foreach (var entry in input.Entries)
        {
            if (entry.FullName is book or rels or types or first or master) continue;
            using var from = entry.Open();
            using var to = dest.CreateEntry(entry.FullName).Open();
            from.CopyTo(to);
        }
        var wb = Load(book); var links = Load(rels); var ct = Load(types);
        var cover = Load(first);
        Cover(Cells(cover), month);
        Put(first, cover);
        var sheets = wb.Element(S + "sheets")!;
        var home = sheets.Elements().ElementAt(1);
        var names = wb.Element(S + "definedNames")!;
        var defs = names.Elements().Where(n => (int?)n.Attribute("localSheetId") == 1).ToArray();
        foreach (var n in names.Elements().Where(n => (int?)n.Attribute("localSheetId") == 2))
            n.SetAttributeValue("localSheetId", month.Crew.Count + 1);
        var link = links.Elements().Single(n => (string?)n.Attribute("Id") == "rId4");
        for (int i = 0; i < month.Crew.Count; i++)
        {
            var p = month.Crew[i];
            var page = Load(master);
            foreach (var view in page.Descendants(S + "sheetView")) view.SetAttributeValue("tabSelected", i == 0);
            Populate(Cells(page), month, p);
            int num = i == 0 ? 2 : 16 + i;
            string path = $"worksheets/sheet{num}.xml";
            Put("xl/" + path, page);
            if (i != 0)
            {
                string drawing = $"drawings/drawing{num}.xml";
                Put("xl/" + drawing, Load(draw));
                var local = Load(masterRels);
                local.Elements().Single().SetAttributeValue("Target", "../" + drawing);
                Put($"xl/worksheets/_rels/sheet{num}.xml.rels", local);
                foreach (var (oldPart, newPart) in new[] { (master, path), (draw, drawing) })
                {
                    var item = new XElement(ct.Elements().Single(n => (string?)n.Attribute("PartName") == "/" + oldPart));
                    item.SetAttributeValue("PartName", "/xl/" + newPart);
                    ct.Add(item);
                }
                var rid = $"rId{20 + i}";
                var clone = new XElement(link);
                clone.SetAttributeValue("Id", rid);
                clone.SetAttributeValue("Target", path);
                links.Add(clone);
                sheets.Elements().Last().AddBeforeSelf(new XElement(S + "sheet", new XAttribute("name", p.Sheet),
                    new XAttribute("sheetId", num), new XAttribute(R + "id", rid)));
            }
            else home.SetAttributeValue("name", p.Sheet);
            foreach (var def in defs)
            {
                var n = new XElement(def);
                n.SetAttributeValue("localSheetId", i + 1);
                n.Value = n.Value.Replace("'MASTER'", "'" + p.Sheet.Replace("'", "''") + "'");
                names.Add(n);
            }
        }
        foreach (var d in defs) d.Remove();
        Put(book, wb); Put(rels, links); Put(types, ct);
    }
    static Dictionary<string, XElement> Cells(XElement sheet) =>
        sheet.Descendants(S + "c").ToDictionary(c => c.Attribute("r")!.Value);
    static void Text(XElement cell, string value)
    {
        if (value.Length > 32767) throw new InvalidDataException("Excel 单格文本过长");
        cell.RemoveNodes();
        cell.SetAttributeValue("t", value == "" ? null : "inlineStr");
        if (value != "") cell.Add(new XElement(S + "is", new XElement(S + "t", new XAttribute(XNamespace.Xml + "space", "preserve"), value)));
    }
    static void Number(XElement c, double? n, string? formula = null)
    {
        c.SetAttributeValue("t", n == null ? "str" : null);
        c.Element(S + "v")?.Remove();
        if (formula != null) c.Element(S + "f")!.Value = formula;
        c.Add(new XElement(S + "v", n?.ToString(CultureInfo.InvariantCulture)));
    }
    static string Col(int slot)
    {
        int c = slot + 2;
        return (c >= 26 ? "A" : "") + (char)('A' + c % 26);
    }
    static void Cover(Dictionary<string, XElement> cells, MonthData m)
    {
        var ship = m.Ship;
        foreach (var (key, value) in new[] { ("B7", ship.Name), ("X7", ship.Imo), ("AT7", ship.Flag) })
            Text(cells[key], cells[key].Value + value);
        if (ship.Updated.Length > 0) Text(cells["B8"], cells["B8"].Value +
            DateTime.ParseExact(ship.Updated, "yyyy-MM-dd", CultureInfo.InvariantCulture)
                .ToString("dd-MMM-yyyy", CultureInfo.InvariantCulture).ToUpperInvariant());
        var captains = m.Crew.Where(c => c.Rank.Equals("MASTER", StringComparison.OrdinalIgnoreCase)).ToList();
        Text(cells["AY42"], captains.Count == 1 ? captains[0].Name : "");
        for (int j = 0; j < m.Page1.Count; j++)
        {
            var job = m.Page1[j];
            foreach (bool port in new[] { true, false })
            {
                var col = job.Watchkeeping ? (port ? "Q" : "E") : (port ? "W" : "K");
                Text(cells[col + (j + 21)], job.At(port));
                double work = job.Pattern(port).Count(c => c == 'V') / 2.0;
                Text(cells[(port ? "AZ" : "AY") + (j + 21)], FormattableString.Invariant($"{work}h/{24 - work}h"));
            }
        }
    }
    static string EventText(ShipEvent e)
    {
        List<string> parts = [ShipEvent.Types[e.Type].English, $"{Job.Time(e.StartSlot)}-{Job.Time(e.EndSlot)}", e.Detail];
        if (e.RestStart != "") parts.Add($"Comp. rest {e.RestStart} to {e.RestEnd}");
        else if (e.Type is "callout" or "emergency") parts.Add("Comp. rest to verify");
        if (e.Basis != "") parts.Add("Ref " + e.Basis);
        if (e.Reviewer != "") parts.Add("Reviewer " + e.Reviewer);
        if (e.Conclusion != "") parts.Add("Review " + e.Conclusion);
        if (e.Reviewer == "" || e.Conclusion == "") parts.Add("Pending review");
        return string.Join(" / ", parts);
    }

    static void Populate(Dictionary<string, XElement> cells, MonthData m, Person p)
    {
        Text(cells["B5"], " " + m.Ship.Name);
        Text(cells["Q5"], m.Ship.Imo);
        Text(cells["AA5"], p.Rank);
        Text(cells["AM5"], p.Name);
        Text(cells["BA5"], $"{p.EndDay:00}/{m.Month:00}/{m.Year}");
        Text(cells["BC5"], "WatchKeeper       " + (p.Watchkeeper ? "Y" : "N"));
        var weekStarts = Enumerable.Range(1, m.Days - 6).Where(d => p.OnBoard(d, 0) && p.OnBoard(d + 6, 47)).ToList();
        for (int d = 1; d <= 32; d++)
        {
            int r = d + 7;
            string s = p.Daily(d);
            int a = d == p.StartDay ? p.StartSlot : 0, b = a + s.Length;
            if (s.Length > 0) Number(cells["A" + r], d);
            else Text(cells["A" + r], "");
            for (int t = 0; t < 48; t++) Text(cells[Col(t) + r], t >= a && t < b && s[t - a] != '0' ? s[t - a].ToString() : "");
            List<string> remarks = [];
            if (s.Length > 0)
            {
                if (s.Length < 48) remarks.Add($"On board {Job.Time(a)}-{Job.Time(b)}");
                remarks.AddRange(p.Events.Where(e => e.Day == d && e.StartSlot >= a && e.EndSlot <= b).Select(EventText));
                if (p.Remarks.TryGetValue(d, out string? value)) remarks.Add(value);
            }
            Text(cells["BC" + r], string.Join(" | ", remarks));
            double worked = s.Count(c => c != '0') / 2.0;
            Number(cells["AY" + r], worked > 0 ? s.Count(c => c == 'X') / 2.0 : null);
            Number(cells["BA" + r], worked > 0 ? worked : null);
            Number(cells["AZ" + r], s.Length > 0 ? s.Count(c => c == '0') / 2.0 : null,
                s.Length > 0 ? $"COUNTBLANK({Col(a)}{r}:{Col(b - 1)}{r})/2" : "\"\"");
            int first = weekStarts.Contains(d) ? d : weekStarts.FirstOrDefault(i => i <= d && d < i + 7);
            Number(cells["BB" + r], first == 0 ? null : Enumerable.Range(first, 7).Sum(i => p.Daily(i).Count(x => x == '0')) / 2.0,
                first == 0 ? "\"\"" : $"SUM(AZ{first + 7}:AZ{first + 13})");
        }
        var active = p.Active;
        Number(cells["AY40"], active.Count(c => c == 'X') / 2.0);
        Number(cells["AZ40"], active.Count(c => c == '0') / 2.0);
        Number(cells["BA40"], active.Count(c => c != '0') / 2.0);
    }
}
