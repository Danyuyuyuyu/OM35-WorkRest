namespace OM35.Desktop;

public sealed partial class MainWindow
{
    bool clipboardBusy;
    async void Fill(char c, bool advance = false)
    {
        if (options.ConfirmLarge && vm.Grid.SlotCount >= 48)
        {
            string value = c == '0' ? L("休息") : c == 'X' ? L("X  加班") : L("V  工作");
            if (!await Dialog(L("确认批量填写"), T($"{Current!.Name}  ·  {vm.Grid.SlotCount * .5:g} h  →  {value}", 16, Text, true),
                L("填充选区"))) return;
        }
        Run(() => vm.Grid.Fill(c, advance && options.Advance), true);
    }

    async void Transfer(Key key)
    {
        if (clipboardBusy || Clipboard == null) return;
        clipboardBusy = true;
        try
        {
            if (key is Key.X or Key.C)
            {
                var copy = vm.Grid.Copy(key == Key.X);
                try { await GridClipboard.WriteAsync(Clipboard, copy); }
                catch { vm.Grid.CancelCopy(); throw; }
                if (page == 0) Refresh(true);
                return;
            }

            var draft = vm.Current;
            var areas = vm.Grid.Areas;
            var pending = vm.Grid.Source;
            var control = table;
            var (text, token) = await GridClipboard.ReadAsync(Clipboard);
            if (control != table || !ReferenceEquals(draft, vm.Current) || areas != vm.Grid.Areas || pending != vm.Grid.Source) return;
            if (text == null) throw new InvalidDataException(L("剪贴板中没有可粘贴的工时。"));
            if (pending is { Cut: true } && token != pending.Token && text.ReplaceLineEndings() == pending.Text.ReplaceLineEndings())
                throw new InvalidDataException(L("无法确认剪切来源，原格已保留。请重新剪切，或按 Esc 后作为普通文本粘贴。"));
            Run(() => vm.Grid.Paste(text, token), true);
        }
        catch (Exception ex) { Warn(ex); }
        finally { clipboardBusy = false; }
    }

    void Keys(object? sender, KeyEventArgs e)
    {
        if (page != 0 || Current == null || FocusManager?.GetFocusedElement() is TextBox) return;
        bool ctrl = (e.KeyModifiers & (KeyModifiers.Control | KeyModifiers.Meta)) != 0;
        bool shift = e.KeyModifiers.HasFlag(KeyModifiers.Shift);
        e.Handled = true;
        if (shift && e.Key == Key.F10) ShowEditMenu();
        else if (ctrl && e.Key is Key.C or Key.X or Key.V) Transfer(e.Key);
        else if (ctrl && e.Key == Key.A) Run(vm.Grid.SelectAll, true);
        else if (ctrl && e.Key is Key.Z or Key.Y) Run(e.Key == Key.Z && !shift ? vm.Undo : vm.Redo, true);
        else if (e.Key == Key.Escape && vm.Grid.Source != null) Run(vm.Grid.CancelCopy, true);
        else if (e.Key == Key.Escape) Run(() => vm.Grid.Set(Selection.At(vm.Grid.Active.Top, vm.Grid.Active.Left)), true);
        else if (!ctrl && e.Key is Key.V or Key.X or Key.Delete or Key.Back or Key.B)
            Fill(e.Key == Key.X ? 'X' : e.Key == Key.V ? 'V' : '0', e.Key is Key.V or Key.X or Key.B);
        else e.Handled = false;
    }

    void ShowEditMenu()
    {
        if (table == null) return;
        var menu = new ContextMenu();
        void Item(string label, Action action, bool enabled = true)
        {
            var item = new MenuItem { Header = label, IsEnabled = enabled };
            item.Click += (_, _) => action();
            menu.Items.Add(item);
        }
        var mod = OperatingSystem.IsMacOS() ? "⌘" : "Ctrl+";
        var canFill = vm.Grid.SlotCount > 0;
        menu.Items.Add(new MenuItem { Header = $"{vm.Grid.SlotCount * .5:g} h   ·   {Current!.Name}", IsEnabled = false });
        Item(L("V  工作"), () => Fill('V'), canFill);
        Item(L("X  加班"), () => Fill('X'), canFill);
        Item(L("B  休息"), () => Fill('0'), canFill);
        menu.Items.Add(new Separator());
        Item(L("剪切工时") + "  " + mod + "X", () => Transfer(Key.X), vm.Grid.CanCopy);
        Item(L("复制工时") + "  " + mod + "C", () => Transfer(Key.C), vm.Grid.CanCopy);
        Item(L("粘贴工时") + "  " + mod + "V", () => Transfer(Key.V));
        if (vm.Grid.Source != null) Item(L("取消复制或剪切　Esc"), () => Run(vm.Grid.CancelCopy, true));
        menu.Items.Add(new Separator());
        Item(L("撤销") + "  " + mod + "Z", () => Run(vm.Undo, true));
        Item(L("重做") + "  " + mod + "Y", () => Run(vm.Redo, true));
        Item(L("备注与事件"), () => Notes(vm.Grid.Active.Top));
        Item(L("按排班填充选区…"), ScheduleSelection, vm.Grid.SlotCount > 0);
        Item(L("批量填写备注…"), NotesSelection, vm.Grid.SlotCount > 0);
        Item(L("管理常用备注…"), ManagePhrases);
        Item(L("全选在船时段") + "  " + mod + "A", () => Run(vm.Grid.SelectAll, true));
        Item(L("录入偏好"), () => Navigate(3, 6));
        menu.Open(table);
    }

    async void ScheduleSelection()
    {
        var portChoice = new ComboBox { ItemsSource = new[] { L("海上"), L("在港") }, SelectedIndex = 0, HorizontalAlignment = HorizontalAlignment.Stretch };
        var sync = new CheckBox { Content = L("向空白备注写入 AT SEA 或 IN PORT") };
        if (await Dialog(L("按排班填充选区"), V(12, T(English ? $"{Current!.Name} · {Current.Rank} · {vm.Grid.SlotCount} cells" : $"{Current!.Name}　·　{Current.Rank}　·　{vm.Grid.SlotCount} 格", 15, Text, true),
            portChoice, sync, Note(L("按已保存的岗位排班覆盖所选在船时段。保留加班、事件及已有备注。"))),
            L("填充选区"), () => vm.Grid.FillSchedule(portChoice.SelectedIndex == 1, sync.IsChecked == true))) Refresh(true);
    }

    async void NotesSelection()
    {
        var days = vm.Grid.Days;
        var input = Input("", L("请输入备注，留空可清除"));
        input.MaxLength = 500;
        var replace = new CheckBox { Content = L("允许替换或清除已有备注") };
        int count = days.Count(Current!.Remarks.ContainsKey);
        if (await Dialog(L("批量填写备注"), V(12,
            T(English ? $"{Current.Name} · {days.Length} days · {count} with notes" : $"{Current.Name}　·　共 {days.Length} 天，其中 {count} 天已有备注", 15, Text, true),
            T(string.Join(English ? ", " : "、", days) + (English ? "" : " 日"), 13, Sub, false, true), PhrasePicker(input), input, replace,
            Note(L("默认只填写空白备注。勾选后，留空保存将清除选中日期的备注。事件不受影响。"))),
            L("保存"), () =>
            {
                if (input.Value() == "" && replace.IsChecked != true) throw new InvalidDataException(L("请填写备注或勾选允许清除。"));
                vm.Grid.FillNotes(input.Value(), replace.IsChecked != true);
            })) Refresh(true);
    }
}
