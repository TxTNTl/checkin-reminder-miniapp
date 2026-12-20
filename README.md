# 打卡提醒助手 · Check-in Reminder

仓库名为 checkin-reminder-miniapp。首版供本人和少量朋友独立使用，新增服务费用必须为 0 元。目标是在一张月历里安排不同工作日，让每个时间点都按北京时间提醒。只提醒，不执行打卡。

**当前为 Phase 2 工程与规则阶段。** [本阶段范围](docs/management/ROADMAP.md#phase2)为首版契约、最小工程及共享规则。正式排班功能尚未开发。以下为产品目标。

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

[公共契约 v1.0.0](docs/management/reviews/T06_FREEZE.md) 与 [T-07 最小工程](docs/management/reviews/T07.md) 已签收。当前按[共享规则开发说明](docs/agents/PROMPTS.md#core-batch)连续交付北京日期、班次排班与提醒计算。

在仓库根目录使用 Node.js 和 npm。已验证环境为 Node 24.24.0、npm 11.6.2，使用已有缓存安装。

```sh
npm ci
npm run typecheck
npm run build
npm test
```

可分别运行 `npm run build:core` 和 `npm run build:edge`。T-07 的 `dist/core/` 只有类型声明。`dist/edge/` 可在 Edge 开发人员模式加载，只显示工程状态页，尚无月历和提醒。

[醒目弹窗 v0.2.2 与专项测试](docs/management/ROADMAP.md#def-3405)已在本地归档。[调度原型 v0.1.0](poc/edge/README.md)仅通过 macOS 清醒调用基线，屏幕共享时系统抑制了横幅。Windows 基线和四项恢复实测暂缓。[平台 G1](docs/management/ROADMAP.md#g1-sampling)仍未放行。
