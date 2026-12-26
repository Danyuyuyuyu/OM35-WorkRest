namespace OM35.Desktop;

public sealed partial class MainWindow
{
    async void Coverage(CheckResult result)
    {
        await Dialog(result.Person.Name + " · " + L("检查范围"), V(12,
            Note(L("未检出违规只适用于有足够记录的完整窗口。")),
            T(string.Join(Environment.NewLine, result.Notes.Select(CheckNote)), 14, Sub, false, true)));
    }
}
