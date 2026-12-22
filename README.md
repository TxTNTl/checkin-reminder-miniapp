# 打卡提醒助手 · Check-in Reminder

仓库名为 checkin-reminder-miniapp。首版供本人和少量朋友独立使用，新增服务费用必须为 0 元。目标是在一张月历里安排不同工作日，让每个时间点都按北京时间提醒。只提醒，不执行打卡。

**[离线月历与文件规则已验收](docs/management/reviews/LOCAL.md)。** 可预览排班、编辑班次、查看下一次打卡和未来五天的缺口。刷新或关闭后重置。月历暂不读写文件、保存数据或触发通知。以下为产品目标。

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

## 现在从哪里开始

**本机体验**　直接打开 `dist/roster-preview/index.html`。也可解压本机的 `dist/delivery/Checkin-Local-20261220.zip`，先读 START.txt，再用 Edge 打开 Calendar.html。独立的 extension 目录仅用于手动提醒实验，和月历没有数据联动。构建产物由 Git 忽略。仅体验月历无需安装扩展。

**两台电脑试用**　将同一 ZIP 复制到各自本机。Windows 右键选择“全部解压缩”，macOS 双击解压。把解压目录放在固定位置。已加载 v0.2.2 的设备沿用原目录，停用其他实验版本。首次加载在独立 Edge 配置打开 `edge://extensions/`，开启开发人员模式，选择“加载解压缩的扩展”，选中直接包含 manifest.json 的 extension 文件夹。详见[微软本地加载说明](https://learn.microsoft.com/zh-cn/microsoft-edge/extensions/getting-started/extension-sideloading)。

打开“打卡提醒助手 · 提醒方式实验”0.2.2，选择“醒目弹窗”，点“测试提醒效果”。关闭预览，选“打卡点”，按北京时间添加约 3 分钟后的虚构计划和下一分钟的第二点。检查“下次唤醒”，收起工具栏面板，保留该配置的浏览器窗口并保持清醒。第一条留窗，第二条应合并，点“知道了”仅结束展示。可在扩展管理页停用。两台电脑各自保存实验记录，不同步。

**工程交接**　[macOS G1 限定放行](docs/management/ROADMAP.md#mac-next)。[T-11 本地存储已签收](docs/management/reviews/T11_R2.md)。[三视图已验收](docs/management/reviews/EDGE_R1.md)，[T-17 定向返修](docs/agents/PROMPTS.md#worker-repair)，正式入口留给 T-24。请按[台账](docs/management/TASKS.md)使用独立副本运行下列命令，保留未提交输入。

在仓库根目录使用 Node.js 和 npm。已验证环境为 Node 24.24.0、npm 11.6.2，使用已有缓存安装。

```sh
npm ci
npm run typecheck
npm run build
npm test
node poc/roster-preview/build.mjs
```

本轮 `npm test` 在三个时区及公共检查中共通过 152 项次。最后一条命令单独生成[离线预览](poc/roster-preview/README.md)。可分别运行 `npm run build:core` 和 `npm run build:edge`。`dist/core/index.js` 提供可执行规则，构建后 `npm run test:core` 在三个时区复跑核心用例。`dist/edge/` 可在 Edge 开发人员模式加载，只显示工程状态页，尚无月历和提醒。

[醒目弹窗 v0.2.2 与专项测试](docs/management/ROADMAP.md#def-3405)已在本地归档。[调度原型 v0.1.0](poc/edge/README.md)已通过 macOS 清醒调用基线。补证中关掉最后一个窗口可能推迟提醒，系统受理也不保证看到横幅。Windows 基线暂缓。仅 macOS 进入平台开发，目标 v0.3.0 内部候选版，尚未接入正式入口。
