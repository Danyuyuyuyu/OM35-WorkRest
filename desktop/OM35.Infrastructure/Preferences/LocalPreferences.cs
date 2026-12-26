using System.Text.Json;

namespace OM35.Infrastructure;

public sealed record EntryPreferences(bool Bars = false, bool Advance = true, bool Weekends = true, bool ConfirmLarge = true);

/// Kept outside vessel backups. Demo and production receive separate root directories.
public sealed class LocalPreferences(string folder)
{
    string EntryPath => Path.Combine(folder, "entry.json");
    public EntryPreferences LoadEntry()
    {
        if (!File.Exists(EntryPath)) return new();
        try { return JsonSerializer.Deserialize<EntryPreferences>(File.ReadAllText(EntryPath)) ?? new(); }
        catch (JsonException) { return new(); }
    }

    public void SaveEntry(EntryPreferences options) =>
        Store.WriteFile(EntryPath, stream => JsonSerializer.Serialize(stream, options));

    string LanguagePath => Path.Combine(folder, "english");
    string PhrasesPath => Path.Combine(folder, "phrases.json");
    public bool English
    {
        get => File.Exists(LanguagePath);
        set
        {
            if (value) File.WriteAllText(LanguagePath, "en");
            else File.Delete(LanguagePath);
        }
    }

    public string[] LoadPhrases()
    {
        if (!File.Exists(PhrasesPath)) return ["AT SEA", "IN PORT"];
        var values = JsonSerializer.Deserialize<string[]>(File.ReadAllText(PhrasesPath));
        return Normalize(values ?? throw new InvalidDataException("常用备注文件格式错误。"));
    }

    public void SavePhrases(IEnumerable<string> phrases)
    {
        var values = Normalize(phrases);
        Store.WriteFile(PhrasesPath, stream => JsonSerializer.Serialize(stream, values));
    }

    static string[] Normalize(IEnumerable<string> phrases)
    {
        var values = phrases.Select(x => x?.Trim() ?? "").Where(x => x.Length > 0).Distinct(StringComparer.Ordinal).ToArray();
        if (values.Length > 30 || values.Any(x => x.Length > 500 || x.Contains('\n') || x.Contains('\r')))
            throw new InvalidDataException("最多保存 30 条常用备注，每条限单行 500 字。");
        return values;
    }
}
