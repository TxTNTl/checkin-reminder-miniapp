# 打卡提醒助手 · Check-in Reminder

仓库名为 checkin-reminder-miniapp。面向容易忘记上下班打卡的轮班用户。目标是在一张月历里安排不同工作日，让每个时间点都按北京时间提醒。只提醒，不执行打卡。

**当前阶段为 Phase 0 规划与公开文档调研。** 尚无应用实现、可运行命令、真实账号资格结论或真机测试结果。以下均是目标能力。

## 产品与技术方向

- 打开即当月月历，点按日期循环排班。内置白班、晚班、休息，可自定义班次与多个提醒时间。
- 每天检查明天起五天内的排班缺口。未设置与休息区分，检查和打卡分别防重。
- 目标平台为微信小程序与 Windows、macOS 的 Microsoft Edge 扩展。推荐单仓共享 TypeScript 规则、两端原生界面、本地优先。Edge 用 MV3 本地调度，微信按账号模板资格和用户授权接轻量云服务。暂不默认跨端同步。
- 微信一次性授权不能保证持续覆盖，Edge 彻底退出或设备休眠时无法保证准点。详见[官方依据与限制](docs/architecture/PLATFORM_LIMITATIONS.md)。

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

授权进入验证阶段后，先按[微信负责人提示词](docs/agents/PROMPTS.md)执行 T-01，确认两种通知是否有合规模板。可同时安排 T-02 与 T-03 分别验证 Windows 和 macOS。根据[阶段放行条件](docs/management/ROADMAP.md)再冻结契约、初始化工程。所有任务以台账为准，尚无可直接执行的安装、启动、构建或测试命令。
