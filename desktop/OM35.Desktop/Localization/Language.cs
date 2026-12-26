using System.Text.Json;
using System.Text.RegularExpressions;

namespace OM35.Desktop;

public sealed partial class MainWindow
{
    readonly string? version;
    static readonly Dictionary<string, string> Translations =
        JsonSerializer.Deserialize<Dictionary<string, string>>(App.Asset("en.json"))!;
    public bool English { get; private set; }

    public void ToggleLanguage()
    {
        preferences.English = !English;
        English = preferences.English;
        Refresh();
    }

    // Only translate known application strings. User-entered names and notes are displayed verbatim.
    string L(string key) => English ? Translations.GetValueOrDefault(key, key) : key;

    string Message(Exception error)
    {
        var message = error.Message;
        if (!English) return message;
        if (message.StartsWith("工作表名重复或无效："))
            return L("工作表名重复或无效") + " · " + message.Split('：', 2)[1];
        if (message.StartsWith("请先在 ") && message.EndsWith("关联的修改。"))
            return "Undo or redo the linked change on the other crew member's timesheet first.";
        if (message.StartsWith('#') && error.InnerException != null)
            return message[..^error.InnerException.Message.Length] + Message(error.InnerException);
        return L(message);
    }

    // Convert only checker-generated coverage and event notices, without changing the rule engine.
    string CheckNote(string note)
    {
        if (!English) return note;
        if (note.StartsWith("上月") || note.StartsWith("下月")) return L(note[..2]) + " · " + L(note[2..]);
        var match = Regex.Match(note, @"^(\d+) 日 (\d{2}:\d{2}) (.+)$");
        if (!match.Success) return L(note);
        var text = match.Groups[3].Value;
        foreach (var (zh, en) in ShipEvent.Types.Values)
        {
            if (!text.StartsWith(zh)) continue;
            var issues = text[zh.Length..].TrimStart('，').Split('、').Select(L);
            return $"Day {match.Groups[1]} {match.Groups[2]} {en} · {string.Join(", ", issues)}";
        }
        return note;
    }
}
