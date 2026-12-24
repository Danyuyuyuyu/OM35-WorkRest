/* Translate only the original UI strings, before any user data is rendered.
   Dynamic views call tr() when rendering. Inputs and saved values stay untouched. */
const labels = {
  "导出完整备份": "Export full backup",
  "导入备份": "Import backup",
  "新增船舶": "Add vessel",
  "返回": "Back",
  "沿用当前名单与排班": "Copy current crew and schedule",
  "首位船员姓名": "First crew member",
  "本机服务连接中断": "Local service disconnected",
  "请保留当前页面，不要刷新或关闭。检查 OM 35 是否仍在运行，必要时重新启动程序。": "Keep this page open. Do not refresh or close it. Check whether OM 35 is running and restart it if needed.",
  "正在自动重连。连接恢复后请核对左下角保存状态。": "Reconnecting automatically. Check the save status after reconnecting.",
  "暂时关闭": "Dismiss",
  "立即重连": "Retry now",
  "船舶管理": "Manage vessels",
  "历史版本": "Version history",
  "数据备份与恢复": "Backup and recovery",
  "OM 35 工时与休息检查": "OM 35 Work & Rest",
  "工时记录": "Work & Rest",
  "编辑船舶信息": "Edit vessel details",
  "船名": "Vessel name",
  "IMO 编号": "IMO number",
  "船旗": "Flag",
  "排班表更新日（可留空）": "Schedule updated on (optional)",
  "完成": "Done",
  "年份": "Year",
  "月份": "Month",
  "工作模式": "Mode",
  "录入": "Entry",
  "复核": "Review",
  "切换夜间模式": "Toggle night mode",
  "夜间模式": "Night mode",
  "夜间": "Night",
  "切换紧凑模式": "Toggle compact view",
  "紧凑模式": "Compact view",
  "紧凑": "Compact",
  "排班设置": "Schedule settings",
  "导出 Excel": "Export Excel",
  "更多操作": "More actions",
  "新窗口查看示例": "Open demo in new window",
  "工具与帮助": "Tools & help",
  "显示设置": "Display settings",
  "界面语言": "Language",
  "清空本月全员工时": "Clear all hours this month",
  "船员名单": "Crew",
  "添加船员": "Add crew member",
  "收起名单": "Collapse roster",
  "编辑船员": "Edit crew member",
  "编辑或删除船员": "Edit or remove crew member",
  "工作 V": "Work V",
  "加班 X": "Overtime X",
  "备注与事件复核": "Review remarks and events",
  "备注与事件": "Notes & events",
  "切换连续时间条": "Toggle continuous time bars",
  "时间条": "Time bars",
  "工时表格，可滚动": "Scrollable work & rest grid",
  "框选后右键或按 V 工作、X 加班、B 休息。每格半小时，空白为休息": "Select cells and right-click or press V for work, X for overtime or B for rest. Each cell is 30 minutes. A blank counts as rest.",
  "工时录入": "Enter hours",
  "选区详情": "Selection",
  "填充选区": "Fill selection",
  "每格 30 分钟": "30 min per cell",
  "选区填为工作 (V)": "Fill with work (V)",
  "工作": "Work",
  "选区填为加班 (X)": "Fill with overtime (X)",
  "加班": "OT",
  "清除选区并计为休息 (B / Delete)": "Clear and count as rest (B / Delete)",
  "休息": "Rest",
  "复制 (Ctrl+C)": "Copy (Ctrl+C)",
  "复制": "Copy",
  "粘贴 (Ctrl+V)": "Paste (Ctrl+V)",
  "粘贴": "Paste",
  "按排班填充选区": "Fill selection from schedule",
  "快速填充 ▾": "Quick fill ▾",
  "为选中日期添加备注": "Add a note to selected days",
  "常用备注 ▾": "Quick notes ▾",
  "撤销 (Ctrl+Z)": "Undo (Ctrl+Z)",
  "撤销": "Undo",
  "重做 (Ctrl+Y)": "Redo (Ctrl+Y)",
  "重做": "Redo",
  "当日统计": "Day totals",
  "小时": "hours",
  "本月合计": "Month totals",
  "工时含加班": "Work includes OT",
  "本月统计": "Monthly hours",
  "复核当前船员": "Review this crew member",
  "违规复核": "Review",
  "上一项": "Previous finding",
  "下一项": "Next finding",
  "收起复核面板": "Close review panel",
  "返回录入": "Return to entry",
  "复核范围": "Review scope",
  "本页": "Current",
  "全部人员": "All crew",
  "按规则筛选": "Filter by rule",
  "30 分钟/格 · 框选后右键操作": "30 min per cell · Right-click a selection for actions",
  "全船复核 ›": "Review all ›",
  "选区操作": "Selection actions",
  "剪切": "Cut",
  "快速填充": "Quick fill",
  "常用备注": "Quick notes",
  "填充选项": "Fill options",
  "保留加班 X": "Keep overtime (X)",
  "海上": "At sea",
  "在港": "In port",
  "同步填写空白备注": "Also fill empty remarks",
  "所选日期 · 每日备注": "Daily notes · Selected days",
  "自定义备注…": "Custom note…",
  "管理常用备注…": "Manage quick notes…",
  "关闭": "Close",
  "取消": "Cancel",
  "保存": "Save",
  "程序未能正常载入": "Could not start OM 35",
  "无法连接本地服务。": "Cannot connect to the local service.",
  "重新载入": "Reload",
  "ROSTER · 人员": "ROSTER",
  "添加人员": "Add crew member",
  "职位": "Rank",
  "如 MASTER / AB / OS": "e.g. MASTER / AB / OS",
  "姓名": "Name",
  "船员姓名": "Crew member’s name",
  "工作表名": "Worksheet",
  "导出 Excel 中的页签名称": "Excel sheet name",
  "每人一张工作表；名称在文件内必须唯一，不能包含 : \\ / ? * [ ] 等字符，也不能用 PAGE 1 / PAGE 3。": "Use a unique sheet name for each person. The characters : \\ / ? * [ ] and the names PAGE 1 and PAGE 3 are reserved.",
  "船员编号": "Crew ID",
  "跨月匹配 · 选填": "Optional · Match across months",
  "未填时按唯一姓名匹配，相邻月份应保持一致": "Use the same ID each month or leave blank to match by unique name",
  "本月起始日（含）": "First day of service",
  "起始时刻": "Start time",
  "本月截止日（含）": "Last day of service",
  "截止时刻": "End time",
  "值班": "Watchkeeper",
  "N — 不值班": "N — Non-watchkeeper",
  "Y — 值班": "Y — Watchkeeper",
  "按上下船时间选择本月有效范围，含起始时刻，不含截止时刻。范围外的工时和备注只保留在草稿中，不计入检查或导出。更换船员请新增人员，避免沿用原记录。": "Use the time on board this month. The start time is included and the end time excluded. Hours and notes outside this period stay in the draft and are excluded from checks and exports. Add a new crew member for a replacement.",
  "删除人员": "Remove crew member",
  "REMARK · 备注": "REMARKS",
  "备注": "Remarks",
  "事件与备注写入当日 Excel 的 Remark 栏。跨午夜事件请分日登记，补休填写实际船时。请同时核对网格，事件不会改写工时或取消告警。": "Events and notes appear in the daily Excel Remark field. Split overnight events at midnight and use ship time for compensatory rest. Check the grid separately. Events do not change hours or dismiss alerts.",
  "＋ 登记召回、应急或例外": "＋ Record a call-out, emergency or exception",
  "每日备注": "Daily remarks",
  "清空每日备注": "Clear daily remarks",
  "保存备注与事件": "Save notes & events",
  "输入帮助": "Input help",
  "时间简写": "Shortcuts for times",
  "按半小时填写，支持跨夜（22-6）。多个时段用空格分开，最多 12 段。留空表示全天休息。": "Use half-hour steps. Overnight shifts like 22-6 are supported. Separate up to 12 periods with spaces. Leave blank for a full day of rest.",
  "连续录入": "Keyboard shortcuts",
  "Enter 向下，Shift + Enter 向上，Tab 切换单元格。Ctrl + D 复制上方排班，Alt + → 将海上排班复制到在港。": "Enter moves down, Shift + Enter moves up and Tab moves to the next cell. Ctrl + D copies the cell above. Alt + → copies sea to port.",
  "可从 Excel 粘贴一列或两列。空白单元格会清空对应排班。": "Paste one or two columns from Excel. Blank cells clear the corresponding schedule.",
  "海上工作时间": "Work at sea",
  "在港工作时间": "Work in port",
  "复制到在港 →": "Copy to port →",
  "← 复制到海上": "← Copy to sea",
  "工 / 休 (h)": "Work/rest (h)",
  "预填工时 ▾": "Fill hours ▾",
  "排班类型": "Schedule",
  "预填范围": "Apply to",
  "当前人员": "Current crew member",
  "同时保存排班，保留加班、备注和事件。": "Also saves this schedule. Overtime, notes and events are kept.",
  "确认预填": "Confirm fill",
  "恢复默认": "Restore defaults",
  "保存排班": "Save schedule",
  "RULEBOOK · 判定口径": "RULEBOOK",
  "规则 R1–R5 说明": "Rules R1–R5",
  "知道了": "Got it"
};

export let english = false;
export const tr = (zh, en) => english ? en : zh;
export const monthName = m => ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m-1];

export function initLanguage(refresh) {
  const bindings = [];
  const walker = document.createTreeWalker(document, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const original = node.data;
    const key = original.trim();
    if (Object.hasOwn(labels,key)) {
      bindings.push(() => { node.data = tr(original,original.replace(key,labels[key])); });
    }
  }
  for (const name of ['title','aria-label','placeholder']) {
    for (const el of document.querySelectorAll('['+name+']')) {
      const key = el.getAttribute(name);
      if (Object.hasOwn(labels,key)) bindings.push(() => el.setAttribute(name,tr(key,labels[key])));
    }
  }
  const picker = document.querySelector('.language-switch');
  function apply() {
    const language = tr('zh-CN','en');
    document.documentElement.lang = language;
    for (const option of picker.querySelectorAll('input')) option.checked = option.value === language;
    for (const update of bindings) update();
  }
  try { english = localStorage.getItem('om35-language') === 'en'; } catch { /* use Chinese */ }
  apply();
  picker.addEventListener('change', e => {
    english = e.target.value === 'en';
    try { localStorage.setItem('om35-language', e.target.value); } catch { /* session only */ }
    apply();
    refresh();
  });
}
