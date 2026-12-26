# OM 35 桌面版架构

解决方案入口为 [OM35.slnx](OM35.slnx)。桌面版源代码和验证脚本集中在 desktop，旧版 app 和 tests 作为独立参照。设计稿在仓库的 docs/om35-v3，运行时使用 Avalonia 原生控件。

## 项目边界

| 项目 | 职责 | 项目依赖 |
| --- | --- | --- |
| OM35.Core | 月表模型、检查、编辑、撤销、保存流程 | 仅 .NET 基础库 |
| OM35.Infrastructure | SQLite、备份交换、Excel 工作簿 | Core |
| OM35.Desktop | 启动、窗口、界面状态、系统剪贴板和文件选择 | Core 和 Infrastructure |
| OM35.Tests | 控制台测试入口、临时数据库、无头界面、兼容性输出 | 通过 Desktop 引入两个底层项目 |

## 文件导航

- [Domain](OM35.Core/Domain) 包含月表、人员、事件、排班、20 岗位默认值及 Checker.cs。R1–R5 的检查实现与 Alpha 1 一致。
- [Application](OM35.Core/Application) 中的 Workspace 持有当前月表、相邻月表和检查结果，通过 IMonthStore 读写。Draft 包含船舶标识、数据、修订号和当前人员序号。
- [Editing](OM35.Core/Editing) 中 Selection 处理矩形，CellMatrix 解析制表符矩阵，GridEditor 处理选区和修改，EditHistory 管理每人独立及跨人员共享的撤销步骤。
- [Persistence](OM35.Infrastructure/Persistence) 中 Store.cs 管理月表、事务、历史和自动备份触发，Store.Backups.cs 管理备份文件交换。两部分共享同一 SQLite 连接和事务。
- [Excel](OM35.Infrastructure/Excel) 包含工作簿生成器和已清理的三页模板。模板和默认岗位表分别编译进使用它们的程序集。
- [MainWindow.cs](OM35.Desktop/MainWindow.cs) 组装窗口、导航、主题和状态栏。[Shared](OM35.Desktop/Shared) 提供通用控件、布局和对话框。[Features](OM35.Desktop/Features) 按 Entry、Review、Schedule、Data 划分界面。各页仍通过 MainWindow 的分部类共享窗口状态。
- [Entry](OM35.Desktop/Features/Entry) 中 Timesheet.cs 负责绘制，Timesheet.Input.cs 处理命中测试、拖动和方向键，EntryCommands.cs 连接快捷键及菜单，GridClipboard.cs 封装 Avalonia 剪贴板。新编辑规则和数据校验集中放在 Core。
- [Tests](OM35.Tests) 分为 Core、Integration 和 Desktop。测试使用内存存储、临时数据库和虚构人员。verify.py 驱动旧版对照及 Excel 校验，package.py 在 Mac 上生成两端自包含包。二者都不进入桌面运行时。

## Alpha 4 与 Alpha 5 的扩展位置

- [MonthOperations.cs](OM35.Core/Application/MonthOperations.cs) 负责建船、切月、清空和历史恢复。已有月表优先于继承选项。恢复必须匹配船舶编号和年月。[MonthComparison.cs](OM35.Core/Application/MonthComparison.cs) 比较月表差异。[Data](OM35.Desktop/Features/Data) 中 Fleet、History 和 Data 负责选择、预览和确认。
- [Store.Migration.cs](OM35.Infrastructure/Persistence/Store.Migration.cs) 配合 Store.Backups.cs 处理旧版备份。预览后重新核对文件摘要，按选定船舶映射新编号，月表与快照在同一事务中追加。
- [CrewBatch.cs](OM35.Core/Application/CrewBatch.cs) 在副本上验证粘贴名单和生成工作表名。[CrewBatchDialogs.cs](OM35.Desktop/Features/Data/CrewBatchDialogs.cs) 负责预览和批量移除确认。
- [ScheduleDraft.cs](OM35.Core/Editing/ScheduleDraft.cs) 暂存多岗位修改。[PlanCommands.cs](OM35.Desktop/Features/Schedule/PlanCommands.cs) 处理切换、保存、退出确认和快捷键。[ScheduleMatcher.cs](OM35.Core/Application/ScheduleMatcher.cs) 供名单导入、选区填充与整月预填共用。Workspace.Prefill 一次提交排班和实际工时。
- [Preferences.cs](OM35.Desktop/Features/Entry/Preferences.cs) 通过 LocalPreferences 将录入选项写入当前数据目录的 entry.json，独立于月表、历史和备份。
- [FleetTests.cs](OM35.Tests/Integration/FleetTests.cs) 验证船舶隔离、继承、快照和迁移。[WorkflowTests.cs](OM35.Tests/Integration/WorkflowTests.cs) 覆盖批量名单、排班草稿和偏好。FeatureTests 还验证取消预填、批量删除确认、取消大选区填写和并发保存冲突后的编辑。

## Alpha 3 的扩展位置

- [CrewRoster.cs](OM35.Core/Application/CrewRoster.cs) 管理名单、工作表名、选中人员及移除前快照。[CrewArchive.cs](OM35.Desktop/Features/Data/CrewArchive.cs) 处理筛选和操作入口。编辑船员不改变检查器的身份匹配规则。
- [ScheduleImport.cs](OM35.Core/Application/ScheduleImport.cs) 解析 Excel 复制出的制表符文本，调用 Job.Parse 校验半小时、跨夜和重叠。预览与写入分开，提交沿用 Workspace.Commit 的整月事务。[SchedulePaste.cs](OM35.Desktop/Features/Schedule/SchedulePaste.cs) 展示新旧值及错误。
- [LocalPreferences.cs](OM35.Infrastructure/Preferences/LocalPreferences.cs) 将常用备注列表写入本地 phrases.json，通过 english 文件记住语言。两项设置独立于月表，不改变旧版备份格式。
- [Language.cs](OM35.Desktop/Localization/Language.cs) 和 [en.json](OM35.Desktop/Assets/en.json) 在显示层翻译界面及检查器生成的提示。动态数量、日期和表格刻度按语言显示。用户填写的数据原样传给控件。
- [ManagementTests.cs](OM35.Tests/Integration/ManagementTests.cs) 覆盖档案、快照、排班和本地偏好。[FeatureTests.cs](OM35.Tests/Desktop/FeatureTests.cs) 在无头窗口验证语言切换、预览、保存和备注选择。

## 一次编辑如何保存

1. 控件将坐标转成 1 起算的日期和 0 起算的半小时格。矩形两端均含，在船结束时间不含。手工填充只处理在船格，粘贴先校验全部目标矩形。
2. GridEditor 在副本中构造修改。剪切用窗口内的来源和剪贴板标识配对，重叠移动先清空副本的源格，再写入已捕获的值。来源内容变更或切月时取消待剪切。
3. Workspace 计算受影响人员的检查结果，将整月交给 IMonthStore.Save 一次。Store 在同一事务内校验修订号、按需创建历史版本并保存。同一月表出现并发修改时拒绝旧修订号。
4. 保存成功后更新内存状态和撤销历史。自动备份发生在事务提交后，失败时单独显示备份警告。跨人员移动在双方栈中共享一个步骤。任一方后续修改尚未撤销时，另一方不能越过该步骤。
5. 船员顺序在一次编辑会话内固定。人员资料、全月排班预填和切月等操作重新载入 Workspace，并清空历史及待剪切来源。

## 回归和打包

构建命令见 [README](README.md)。新增功能应在对应测试目录补充用例，并在 Program.cs 中调用。运行 verify.py 可对照旧检查器、双向备份和 Excel 输出。Alpha 2 的无头界面测试还覆盖多选、拖动填充、表头、快捷键及剪贴板标识。

[Directory.Build.props](Directory.Build.props) 统一管理版本号、目标框架和运行平台。依赖按项目锁定。生成文件在 bin、obj、仓库 build 及 dist 目录。发行目录按版本隔离，测试和演示数据与正式记录分开。Windows 实机输入、剪贴板、Excel 重算及打印仍需单独验收。
