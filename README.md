# 打卡提醒助手 · Check-in Reminder

仓库名为 checkin-reminder-miniapp。首版供本人和少量朋友独立使用，新增服务费用必须为 0 元。目标是在一张月历里安排不同工作日，让每个时间点都按北京时间提醒。只提醒，不执行打卡。

**当前为 Phase 1 技术验证。** [T-29 调度实验 v0.1.0](poc/edge/README.md) 已完成原型评审。正式排班功能尚未开发，双系统均已观察到相邻分钟提醒，仍在采样，G1 未放行。以下为产品目标。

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

[醒目弹窗 v0.2.2 原型及专项测试已签收](docs/management/ROADMAP.md#def-3405)，DEF-3401～3405 已关闭。下一步按[交接提示词](docs/agents/PROMPTS.md#phase1-next)准备本地版本归档，分别核对 Windows 和 macOS 的[调度样本缺口](docs/management/ROADMAP.md#g1-sampling)。

T-02 和 T-03 仍用[同一份调度原型](poc/edge/extension/)分别记录，四项恢复实测暂缓。交互实验不计入 [G1](docs/management/ROADMAP.md)。正式应用尚无构建或运行命令。
