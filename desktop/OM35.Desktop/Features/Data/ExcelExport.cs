using System.Text.RegularExpressions;

namespace OM35.Desktop;

public sealed partial class MainWindow
{
    async void ExportExcel()
    {
        if (PlanDirty()) { Warn(new InvalidOperationException(L("请先保存排班或按 Esc 放弃修改。"))); return; }
        try
        {
            var month = Month;
            var warnings = vm.Checks.SelectMany(c => c.Notes.Select(n => c.Person.Name + " · " + CheckNote(n))).Distinct().ToList();
            var list = V(6, Note(English ? $"{month.Crew.Count} crew, {vm.Issues.Count} findings. Verify hours, service dates and adjacent months." : $"全船 {month.Crew.Count} 人，{vm.Issues.Count} 项提示。请确认实际工时、在船范围及跨月记录。"));
            foreach (var s in warnings) list.Children.Add(T(s, 13, Sub, false, true));
            if (!await Dialog(L("导出 Excel"), list, L("继续导出"))) return;
            string title = Regex.Replace(month.Ship.Name, @"[<>:""/\\|?*\p{Cc}]", "_");
            var path = await SavePath($"OM35_{month.Year}-{month.Month:00}_{title}.xlsx", "xlsx");
            if (path == null) return;
            await Task.Run(() => Store.WriteFile(path, s => Workbook.Write(month, s)));
            await Dialog(L("已导出 Excel"), T(path, 14, Sub, false, true));
        }
        catch (Exception e) { Warn(e); }
    }
}
