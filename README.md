# 打卡提醒助手 · Check-in Reminder

仓库名为 checkin-reminder-miniapp。首版供本人和少量朋友独立使用，新增服务费用必须为 0 元。目标是在一张月历里安排不同工作日，让每个时间点都按北京时间提醒。只提醒，不执行打卡。

**当前阶段为 Phase 0 规划与公开文档调研。** 尚无应用实现、可运行命令、真实账号资格结论或真机测试结果。以下均是目标能力。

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

## 下一阶段从哪里开始

授权进入验证阶段后，先按[首项提示词](docs/agents/PROMPTS.md)执行 T-29，共用一个最小验证扩展，再用同一版本分别执行 Windows T-02 和 macOS T-03。手机日历验证 T-32 可独立进行。按[路线图](docs/management/ROADMAP.md)决定后续开发。当前没有安装、构建或运行命令。
