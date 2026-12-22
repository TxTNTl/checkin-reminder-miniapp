# 打卡提醒助手 · Check-in Reminder

仓库名为 checkin-reminder-miniapp。首版供本人和少量朋友独立使用，新增服务费用必须为 0 元。目标是在一张月历里安排不同工作日，让每个时间点都按北京时间提醒。只提醒，不执行打卡。

**Edge v0.3.0 内部候选版，优先验证 Windows。** 已接入月历、班次、设置、本机持久化与提醒。Windows 后台可靠性尚未放行，请保留备用提醒。[实测范围和风险](docs/management/reviews/T24_WIN.md)。

## 产品与技术方向

- 打开即当月月历，点按日期循环排班。内置白班、晚班、休息，可自定义班次与多个提醒时间。
- 每天检查明天起五天内的排班缺口。未设置与休息区分，检查和打卡分别防重。
- 首版在 Windows 和 macOS 的 Edge 上运行。采用 MV3、TypeScript 和本地存储。每个人独立排班，不建账号、不设服务器、不自动同步。预留手动 JSON 导入导出，手机日历文件仅作可选验证。
- 微信尚未注册，云服务与小程序开发暂缓。手机与电脑可各提醒一次。电脑重启需等对应 Edge 配置文件运行后才有机会补发，详见[规则 R6](docs/product/PRD.md)和[平台限制](docs/architecture/PLATFORM_LIMITATIONS.md)。

## 目录与阅读入口

| 位置 | 职责 |
|---|---|
| [AGENTS.md](AGENTS.md) | 新会话先读，包含约束、必读文件与交接要求 |
| [docs/product](docs/product/PRD.md) | 需求、编号、MVP、业务规则和非目标 |
| [docs/design](docs/design/UI_UX.md) | 三个原生界面、交互和异常状态 |
| [docs/architecture](docs/architecture/ARCHITECTURE.md) | 方案、技术栈、拟建目录、[模型](docs/architecture/DATA_MODEL.md)与[通知](docs/architecture/NOTIFICATION.md) |
| [docs/management](docs/management/ROADMAP.md) | 阶段、[任务与状态](docs/management/TASKS.md)、[决策与待确认问题](docs/management/DECISIONS.md) |
| [docs/agents](docs/agents/WORKFLOW.md) | 角色、分支隔离、接口变更和[可复制提示词](docs/agents/PROMPTS.md) |
| [docs/testing](docs/testing/TEST_PLAN.md) | 需求关联用例、实机矩阵、受限与放行标准 |

## 本机安装

1. 使用本地 `dist/delivery/Checkin-Edge-0.3.0.zip`，全部解压到固定位置。已有同名解压目录可直接使用。压缩包与目录均由 Git 忽略。只从源码构建时可直接加载 `dist/edge/`。
2. 建议使用独立的 Edge 配置，停用其他提醒实验版本。打开 `edge://extensions/`，开启开发人员模式，点“加载解压缩的扩展”，选择直接包含 manifest.json 的目录。不要同时加载两份候选。扩展只申请闹钟和通知权限。
3. 从工具栏打开月历，或点“在标签页打开”。先用虚构日期，点按切换白班、晚班、休息和未设置，等“已保存”再关闭。班次管理可编辑时间。重开核对排班和下一点。提醒设置中可选择醒目弹窗，按需关闭声音。默认系统通知，排班缺失每天北京时间 20:00 单独检查。
4. 请保持设备清醒、目标配置留窗，允许系统通知并检查勿扰模式。系统受理不保证看到。打卡仅在北京当日迟到不超过 10 分钟时可补发。关窗、退出、休眠或重启可能错过。Windows [T-02 待测](docs/evidence/edge-windows.md)，[macOS 限定 G1](docs/management/ROADMAP.md#mac-next)仅覆盖当时的原型和条件。

数据仅在此扩展和配置内。未接入导入导出或自动同步。升级请保持同一配置和目录，先验证可回退再更新。异常时停用并保留原目录、配置和本地数据，勿卸载、清库或用旧快照覆盖。卸载或更换目录可能导致排班丢失或无法读取。

## 工程验证

使用 Node 24.24.0、npm 11.6.2，在干净输出目录构建。Windows 可用 npm.cmd。本机若未配置 npm，可先在本仓 PowerShell 会话执行 `$env:Path = "$PWD\dist\tools;" + $env:Path` 使用已准备的本地工具，其他机器需自备 Node 和 npm。

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm test
```

npm test 含核心与 Edge 构建、权限与产物检查及三时区回归。浏览器独立测试步骤见 [T-24 记录](docs/management/reviews/T24_WIN.md)。[T-17 二轮已签收](docs/management/reviews/EDGE_R2.md)，[台账](docs/management/TASKS.md)保留未验项。v0.1.0、v0.2.2 及离线预览为独立实验，不迁移数据。
