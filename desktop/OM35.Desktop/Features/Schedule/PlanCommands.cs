namespace OM35.Desktop;

public sealed partial class MainWindow
{
    ScheduleDraft? planDraft;
    ScheduleDraft DraftPlan => planDraft ??= new(Month.Page1);
    bool confirmingClose;

    string EditorText() => editorState == null ? "" :
        string.Join(" ", editorState.Fields.Select(pair => pair.A.Value() + "-" + pair.B.Value()));

    bool PlanDirty()
    {
        if (page != 2 || Current == null) return false;
        if (planDraft?.Changed > 0) return true;
        if (editorState == null) return false;
        try { return Job.Parse(EditorText(), out _) != Month.Page1[job].At(port); }
        catch (FormatException) { return true; }
    }

    void CapturePlan()
    {
        if (editorState == null) return;
        // Keep the active fields wired until a successful refresh or commit.
        DraftPlan.Update(job, port, EditorText());
    }

    void SwitchPlan(Action change) => Run(() => { CapturePlan(); change(); });
    void SavePlan() => Run(() =>
    {
        CapturePlan();
        if (DraftPlan.Changed > 0) ApplyPlan([.. DraftPlan.Items]);
    });
    void ResetPlanEditor()
    {
        editorState = null;
        planDraft = null;
    }

    async Task<bool> AllowDiscard()
    {
        if (!PlanDirty()) return true;
        if (!await Dialog(L("尚未保存排班"), Note(L("放弃本轮所有未保存的排班修改？取消后可按 Ctrl+S 保存。")), L("放弃修改"))) return false;
        ResetPlanEditor();
        return true;
    }

    async void ConfirmClosing(object? sender, WindowClosingEventArgs e)
    {
        if (!PlanDirty()) return;
        e.Cancel = true;
        if (confirmingClose) return;
        confirmingClose = true;
        try { if (await AllowDiscard()) Close(); }
        finally { confirmingClose = false; }
    }

    async void ResetShift()
    {
        if (await Dialog(L("恢复默认班次"), Note(L("将当前岗位当前模式重置为默认班次，保存后生效。")), L("重置")))
            Run(() => { DraftPlan.Reset(job, port); editorState = null; });
    }

    async void CopySea()
    {
        if (!await Dialog(L("海上复制到在港"), Note(L("将用当前岗位的海上班次覆盖在港草稿，保存后生效。")), L("复制"))) return;
        SwitchPlan(() => { DraftPlan.SeaToPort(job); port = true; });
    }

    void PlanKeys(object? sender, KeyEventArgs e)
    {
        if (page != 2 || editorState == null) return;
        bool ctrl = (e.KeyModifiers & (KeyModifiers.Control | KeyModifiers.Meta)) != 0;
        e.Handled = true;
        if (ctrl && e.Key == Key.S) SavePlan();
        else if (ctrl && e.Key == Key.D) CopyPrevious();
        else if (e.Key == Key.Right && e.KeyModifiers.HasFlag(KeyModifiers.Alt)) CopySea();
        else if (e.Key == Key.Escape) DiscardPlan();
        else if (e.Key == Key.Enter && e.Source is TextBox box)
        {
            var fields = editorState.Fields.SelectMany(pair => new[] { pair.A, pair.B }).ToList();
            int next = fields.IndexOf(box) + (e.KeyModifiers.HasFlag(KeyModifiers.Shift) ? -1 : 1);
            if (next >= 0 && next < fields.Count) { fields[next].Focus(); fields[next].SelectAll(); }
        }
        else e.Handled = false;
    }

    async void CopyPrevious()
    {
        if (job == 0) { Warn(new InvalidOperationException(L("当前已是首个岗位。"))); return; }
        if (await Dialog(L("复制上一岗位"), Note($"{DraftPlan.Items[job - 1].Rank}  →  {DraftPlan.Items[job].Rank}    ·    {(port ? L("在港") : L("海上"))}"), L("复制")))
            Run(() => { DraftPlan.CopyPrevious(job, port); editorState = null; });
    }

    async void DiscardPlan()
    {
        if (await AllowDiscard()) { ResetPlanEditor(); Refresh(); }
    }
}
