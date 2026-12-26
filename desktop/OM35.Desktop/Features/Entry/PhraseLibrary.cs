namespace OM35.Desktop;

public sealed partial class MainWindow
{
    Control PhrasePicker(TextBox input)
    {
        try
        {
            var phrases = preferences.LoadPhrases();
            if (phrases.Length == 0) return new Border();
            var picker = new ComboBox
            {
                PlaceholderText = L("选择常用备注"),
                ItemsSource = phrases,
                HorizontalAlignment = HorizontalAlignment.Stretch
            };
            picker.SelectionChanged += (_, _) =>
            {
                if (picker.SelectedItem is string phrase)
                {
                    input.Text = phrase;
                    input.CaretIndex = phrase.Length;
                    picker.SelectedIndex = -1;
                }
            };
            return picker;
        }
        catch (Exception e) { return T(Message(e), 12, Alert, false, true); }
    }

    async void ManagePhrases()
    {
        try
        {
            var editor = Input(string.Join(Environment.NewLine, preferences.LoadPhrases()));
            editor.AcceptsReturn = true;
            editor.Height = 270;
            await Dialog(L("常用备注库"), V(12, Note(L("每行一条，最多 30 条。重复项和空行会自动移除。仅保存在本机，不影响已填写的备注。")), editor),
                L("保存"), () => preferences.SavePhrases((editor.Text ?? "").ReplaceLineEndings("\n").Split('\n')));
        }
        catch (Exception e) { Warn(e); }
    }
}
