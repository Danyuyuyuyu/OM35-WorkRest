using Microsoft.Data.Sqlite;
using OM35.Core;

namespace OM35.Infrastructure;

public record SheetInfo(Guid Vessel, int Period, string Ship, string Saved, int Count, long Id, string Reason);
public record BackupVessel(Guid Id, string Name, int[] Periods, int Versions);
public record BackupPreview(int Ships, int Months, int Versions, string Digest,
    BackupVessel[] Vessels, long ConvertedSlots);

/// Separate v3 database. Backup exchange uses v2's gzip JSON lines contract.
public sealed partial class Store : IMonthStore, IDisposable
{
    readonly SqliteConnection db;
    SqliteTransaction? transaction;
    public string Folder { get; }
    public string Backups => Path.Combine(Folder, "backups");
    public Store(string folder)
    {
        Folder = folder;
        Directory.CreateDirectory(Backups);
        db = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(folder, "om35-v3.sqlite3"),
            Pooling = false,
            DefaultTimeout = 4
        }.ToString());
        db.Open();
        using var setup = Command("""
            CREATE TABLE IF NOT EXISTS months(
              vessel TEXT, period INTEGER, rev INTEGER, saved TEXT, selected INTEGER, payload TEXT,
              PRIMARY KEY(vessel,period));
            CREATE TABLE IF NOT EXISTS history(
              vessel TEXT, period INTEGER, rev INTEGER, saved TEXT, selected INTEGER, payload TEXT,
              kind TEXT, label TEXT, id INTEGER PRIMARY KEY);
            """);
        setup.ExecuteNonQuery();
    }
    public void Dispose() => db.Dispose();
    SqliteCommand Command(string sql, params object[] args)
    {
        var cmd = db.CreateCommand();
        cmd.Transaction = transaction;
        cmd.CommandText = sql;
        for (int i = 0; i < args.Length; i++) cmd.Parameters.AddWithValue("$" + i, args[i]);
        return cmd;
    }
    T Atomic<T>(Func<T> action)
    {
        using var tx = db.BeginTransaction();
        transaction = tx;
        try { var result = action(); tx.Commit(); return result; }
        finally { transaction = null; }
    }

    public List<SheetInfo> List(bool history = false)
    {
        using var cmd = Command("SELECT vessel,period,json_extract(payload,'$.ship.name'),saved,json_array_length(payload,'$.crew')," +
            (history ? "id,label FROM history ORDER BY id DESC" : "0,'' FROM months ORDER BY rev DESC"));
        using var reader = cmd.ExecuteReader();
        List<SheetInfo> rows = [];
        while (reader.Read()) rows.Add(new(Guid.Parse(reader.GetString(0)), reader.GetInt32(1), reader.GetString(2),
            reader.GetString(3), reader.GetInt32(4), reader.GetInt64(5), reader.GetString(6)));
        return rows;
    }
    public Draft? Read(Guid vessel, int period, long historyId = 0)
    {
        using var cmd = Command("SELECT payload,rev,selected FROM " +
            (historyId > 0 ? "history WHERE id=$2 AND " : "months WHERE ") + "vessel=$0 AND period=$1", vessel.ToString(), period, historyId);
        using var r = cmd.ExecuteReader();
        return r.Read() ? new(vessel, MonthData.Decode(r.GetString(0)), r.GetInt64(1), r.GetInt32(2)) : null;
    }
    long Next()
    {
        using var cmd = Command("SELECT coalesce(max(rev),0)+1 FROM months");
        return (long)cmd.ExecuteScalar()!;
    }
    public string? BackupWarning { get; private set; }
    public Draft Save(Draft d, string reason = "")
    {
        Draft saved = SaveDraft(d, reason);
        BackupWarning = null;
        // The draft transaction is committed. Backup errors must not invalidate its revision.
        try
        {
            if (!File.Exists(Path.Combine(Folder, "manual-only")))
            {
                foreach (var (label, pattern, limit) in new[] { ("每日", "yyyyMMdd", 30), ("每月", "yyyyMM", 12) })
                {
                    var today = label + "-" + DateTime.Now.ToString(pattern);
                    if (Directory.EnumerateFiles(Backups, today + "*.om35bak").Any()) continue;
                    Backup(label);
                    var files = new DirectoryInfo(Backups).GetFiles(label + "-*.om35bak")
                        .Where(f => System.Text.RegularExpressions.Regex.IsMatch(f.Name, @"^" + label + @"-[0-9]{8}-[0-9]{6}-[0-9]{3}\.om35bak$"))
                        .OrderByDescending(f => f.Name);
                    foreach (var f in files.Skip(limit)) f.Delete();
                }
            }
        }
        catch (Exception e) { BackupWarning = e.Message; }
        return saved;
    }

    Draft SaveDraft(Draft d, string reason) => Atomic(() =>
    {
        d.Data.Validate();
        if (d.Selected < 0 || d.Selected >= d.Data.Crew.Count) throw new InvalidDataException("请先添加船员");
        var vessel = d.Vessel.ToString();
        var current = Read(d.Vessel, d.Data.Period);
        if ((current?.Revision ?? 0) != d.Revision) throw new InvalidOperationException("该月表已在其他窗口更新，请重新载入。");
        string now = DateTimeOffset.Now.ToString("O");
        if (current != null)
        {
            using var snapshot = Command("""
                INSERT INTO history(vessel,period,rev,saved,selected,payload,kind,label)
                SELECT *,CASE WHEN $2='' THEN 'day' ELSE 'manual' END,
                  CASE WHEN $2='' THEN '每日快照' ELSE $2 END FROM months
                WHERE vessel=$0 AND period=$1 AND ($2<>'' OR substr(saved,1,10)<>$3)
                """, vessel, d.Data.Period, reason, now[..10]);
            snapshot.ExecuteNonQuery();
        }
        long rev = Next();
        using var save = Command("INSERT OR REPLACE INTO months VALUES($0,$1,$2,$3,$4,$5)",
            vessel, d.Data.Period, rev, now, d.Selected, d.Data.Encode());
        save.ExecuteNonQuery();
        return d with { Revision = rev };
    });
}
