using Avalonia.Platform.Storage;

namespace OM35.Desktop;

public sealed partial class MainWindow
{
    async Task<string?> SavePath(string suggested, string ext)
    {
        var file = await StorageProvider.SaveFilePickerAsync(new FilePickerSaveOptions
        {
            SuggestedFileName = suggested,
            DefaultExtension = ext,
            ShowOverwritePrompt = true,
            FileTypeChoices = [new(ext) { Patterns = ["*." + ext] }]
        });
        return file?.TryGetLocalPath();
    }
}
