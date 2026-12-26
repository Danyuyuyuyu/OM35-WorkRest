using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;

internal static class FleetTests
{
    public static void Run(DirectoryInfo dir)
    {
        var path = Path.Combine(dir.FullName, "fleet");
        using var store = new Store(path);
        var ws = new Workspace(store);
        var id = Guid.NewGuid();
        var sample = GridTests.Sample();
        sample.Page1[0] = sample.Page1[0] with { Port = "2200-0600" };
        ws.Open(store.Save(new(id, sample)));
        ws.Grid.Fill('V');
        ws.Select(1); ws.Grid.Fill('X'); ws.Select(0);
        ws.ClearHours(false);
        Expect(ws.Person!.Active[0] == '0' && ws.Month.Crew[1].Active[0] == 'X', "single clear");
        ws.ClearHours(true);
        Expect(ws.Month.Crew.All(x => x.Active.All(c => c == '0')) && ws.Person!.Events.Count == 1 &&
            ws.Person.Remarks[1] == "keep" && ws.Month.Page1[0].Port == "2200-0600", "clear preserves non-hour data");
        var snap = store.Read(id, 202402, store.List(true).Last().Id)!;
        var diff = MonthComparison.Compare(ws.Month, snap.Data);
        Expect(diff.People.Count == 2 && diff.People.All(x => x.Slots == 1 && x.Days.SequenceEqual([1])), "date differences");
        ws.RestoreSnapshot(snap);
        Expect(ws.Month.Crew[0].Active[0] == 'V' && store.List(true)[0].Reason == "恢复前", "restore with snapshot");
        ws.GoToMonth(2025, 1);
        Expect(ws.Month.Crew.Count == 3 && ws.Month.Crew.All(c => c.StartDay == 1 && c.EndDay == 31 &&
            c.Remarks.Count + c.Events.Count == 0) && ws.Month.Page1[0].Port == "2200-0600", "new period template");
        ws.GoToMonth(2024, 2, false, false);
        Expect(ws.Month.Crew[0].Active[0] == 'V', "existing period never overwritten");
        ws.GoToMonth(2025, 2, false, false);
        Expect(ws.Person == null && ws.Month.Page1.SequenceEqual(Job.Defaults()), "fresh month options");
        Reject(() => ws.GoToMonth(2101, 1), "month bounds");
        ws.GoToMonth(2024, 2);
        ws.CreateVessel(new Ship("Test"), true);
        var second = ws.Current.Vessel;
        Expect(id != second && ws.Month.Crew.Count == 3 && ws.Person!.Events.Count == 0 &&
            ws.Person.Active.All(c => c == '0') && store.Read(id, 202402)!.Data.Crew[0].Active[0] == 'V', "same-name vessel isolation");
        Reject(() => ws.RestoreSnapshot(snap), "cross-vessel restore");
        ws.GoToMonth(2025, 1); ws.Grid.Fill('V');
        ws.ChangeMonth(-1);
        Expect(ws.Month.Period == 202412 && ws.Checks[0].Next, "adjacent year");
        string file = Path.Combine(path, "fleet.om35bak");
        Store.WriteFile(file, store.Export);
        using var target = new Store(Path.Combine(dir.FullName, "filtered"));
        var preview = target.LoadBackup(file);
        Expect(preview.Ships == 2 && preview.Vessels.Single(v => v.Id == second).Periods.Length == 2, "migration preview");
        Reject(() => target.LoadBackup(file, "changed", id), "digest mismatch");
        Reject(() => target.LoadBackup(file, preview.Digest, Guid.NewGuid()), "unknown vessel");
        Expect(target.List().Count == 0, "rollback failed migration");
        target.LoadBackup(file, preview.Digest, id);
        Expect(target.List().Single().Vessel != id && target.List(true).Count == 3, "import one vessel including history");

        // Synthetic older record inside a portable archive, with original checksum.
        var payload = System.Text.Json.Nodes.JsonNode.Parse(sample.Encode())!;
        payload["recordVersion"] = 2;
        payload["crew"]![0]!["marks"]![0] = "B?" + new string('0', 46);
        object?[] row = [id, 202402, 1, "2024-02-01T12:00:00Z", 0, null, "", payload];
        var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(row) + "\n");
        Store.WriteFile(file, output =>
        {
            using var zip = new GZipStream(output, CompressionMode.Compress);
            zip.Write("OM35-BACKUP 1\n"u8);
            zip.Write(bytes);
            zip.Write(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new { sha256 = Convert.ToHexStringLower(SHA256.HashData(bytes)) }) + "\n"));
        });
        var old = target.LoadBackup(file);
        Expect(old.ConvertedSlots == 2, "legacy preview");
        target.LoadBackup(file, old.Digest);
        Expect(target.Read(target.List()[0].Vessel, 202402)!.Data.Crew[0].Marks[0].StartsWith("00"), "legacy conversion");
        Console.WriteLine("Fleet isolation, month options, clear, diff, recovery and selective migration OK");
    }
}
