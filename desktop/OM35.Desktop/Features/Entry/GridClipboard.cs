using Avalonia.Input.Platform;

namespace OM35.Desktop;

/// The custom format identifies this window's transfer even when another app copies identical text.
internal static class GridClipboard
{
    static readonly DataFormat<string> CopyId = DataFormat.CreateStringApplicationFormat("om35.grid.copy");

    public static async Task WriteAsync(IClipboard clipboard, GridCopy copy)
    {
        var data = new DataTransfer();
        var item = DataTransferItem.CreateText(copy.Text);
        item.Set(CopyId, copy.Token);
        data.Add(item);
        await clipboard.SetDataAsync(data);
    }

    public static async Task<(string? Text, string? Token)> ReadAsync(IClipboard clipboard)
    {
        using var data = await clipboard.TryGetDataAsync();
        if (data == null) return (null, null);
        return (await data.TryGetTextAsync(), await data.TryGetValueAsync(CopyId));
    }
}
