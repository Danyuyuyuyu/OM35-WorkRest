using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

using OM35.Core;

namespace OM35.Infrastructure;

public sealed partial class Store
{
    public void Export(Stream destination) => Atomic(() =>
    {
        using var zip = new GZipStream(destination, CompressionLevel.Fastest, true);
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        zip.Write("OM35-BACKUP 1\n"u8);
        int count = 0;
        foreach (string sql in new[] { "SELECT *,NULL,'' FROM months ORDER BY rev", "SELECT * FROM history ORDER BY id" })
        {
            using var command = Command(sql);
            using var r = command.ExecuteReader();
            while (r.Read())
            {
                var payload = System.Text.Json.Nodes.JsonNode.Parse(r.GetString(5))!;
                payload["recordVersion"] = 3;
                object?[] row = [r.GetString(0),r.GetInt32(1),r.GetInt64(2),r.GetString(3),
                    r.GetInt32(4),r.IsDBNull(6)?null:r.GetString(6),r.GetString(7),payload];
                byte[] bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(row) + "\n");
                hash.AppendData(bytes);
                zip.Write(bytes);
                count++;
            }
        }
        if (count == 0) throw new InvalidOperationException("尚无已保存月表");
        string digest = Convert.ToHexStringLower(hash.GetHashAndReset());
        zip.Write(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new { sha256 = digest }) + "\n"));
        return count;
    });

    // Preview verifies every record, then import verifies the same digest before commit.
    public BackupPreview LoadBackup(string path, string? confirmed = null, Guid? onlyVessel = null) => Atomic(() =>
    {
        using var file = File.OpenRead(path);
        if (file.Length > 512L * 1024 * 1024) throw new InvalidDataException("备份过大");
        using var zip = new GZipStream(file, CompressionMode.Decompress);
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        using var stream = new BufferedStream(zip);
        long total = 0;
        byte[] Line()
        {
            using var line = new MemoryStream();
            for (; ; )
            {
                int c = stream.ReadByte();
                if (c < 0 || ++total > 2147483648 || line.Length >= 8 * 1024 * 1024 + 1024) throw new InvalidDataException("备份不完整或容量超限");
                line.WriteByte((byte)c);
                if (c == 10) return line.ToArray();
            }
        }
        if (!Line().AsSpan().SequenceEqual("OM35-BACKUP 1\n"u8)) throw new InvalidDataException("备份格式不符");
        Dictionary<Guid, Guid> mapping = [];
        HashSet<(Guid, int)> months = [];
        Dictionary<Guid, string> names = [];
        Dictionary<Guid, int> historyCounts = [];
        int versions = 0;
        long converted = 0;
        long next = Next();
        while (true)
        {
            byte[] bytes = Line();
            using var doc = JsonDocument.Parse(bytes);
            var r = doc.RootElement;
            if (r.ValueKind == JsonValueKind.Object)
            {
                string digest = Convert.ToHexStringLower(hash.GetHashAndReset());
                if (months.Count == 0 || digest != r.GetProperty("sha256").GetString() ||
                   (confirmed != null && confirmed != digest) || stream.ReadByte() != -1)
                    throw new InvalidDataException("备份校验失败，未导入任何记录");
                if (onlyVessel.HasValue && !names.ContainsKey(onlyVessel.Value))
                    throw new InvalidDataException("月表记录无效");
                var grouped = months.GroupBy(x => x.Item1).Select(group =>
                    new BackupVessel(group.Key, names[group.Key], group.Select(x => x.Item2).Order().ToArray(),
                        historyCounts.GetValueOrDefault(group.Key))).ToArray();
                return new BackupPreview(mapping.Count, months.Count, versions, digest, grouped, converted);
            }
            hash.AppendData(bytes);
            if (r.GetArrayLength() != 8 || r[2].GetInt64() is <= 0 or >= 9007199254740992 || r[6].GetString() is not { Length: <= 60 })
                throw new InvalidDataException("未知记录版本");
            Guid key = r[0].GetGuid();
            mapping.TryAdd(key, Guid.NewGuid());
            var data = DecodeBackupMonth(r[7], ref converted);
            var period = r[1].GetInt32();
            var selected = r[4].GetInt32();
            string saved = r[3].GetString()!;
            bool version = r[5].ValueKind != JsonValueKind.Null;
            if (period != data.Period || selected < 0 || selected >= data.Crew.Count || !DateTimeOffset.TryParse(saved, out _) ||
               (version ? !months.Contains((key, period)) : !months.Add((key, period)))) throw new InvalidDataException("月表记录无效");
            if (version)
            {
                if (r[5].GetString() is not ("auto" or "manual" or "day" or "clear" or "delete" or "prefill" or "paste" or "restore"))
                    throw new InvalidDataException("未知记录版本");
                versions++;
                historyCounts[key] = historyCounts.GetValueOrDefault(key) + 1;
            }
            else names[key] = data.Ship.Name;
            if (confirmed == null || (onlyVessel.HasValue && key != onlyVessel)) continue;
            using var insert = Command(version ?
                "INSERT INTO history VALUES($0,$1,$2,$3,$4,$5,$6,$7,NULL)" :
                "INSERT INTO months VALUES($0,$1,$2,$3,$4,$5)", mapping[key].ToString(), period, next++, saved, selected,
                data.Encode(), r[5].GetString() ?? "", r[6].GetString() ?? "");
            insert.ExecuteNonQuery();
        }
    });
    public static void WriteFile(string path, Action<Stream> write)
    {
        string temp = path + "." + Guid.NewGuid() + ".tmp";
        try
        {
            using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None)) write(file);
            File.Move(temp, path, true);
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }
    public void Backup(string label) => WriteFile(Path.Combine(Backups, $"{label}-{DateTime.Now:yyyyMMdd-HHmmss-fff}.om35bak"), Export);
}
