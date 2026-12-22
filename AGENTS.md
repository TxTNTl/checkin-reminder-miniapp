# Agent 工作入口

打卡提醒助手为个人轮班用户提供月历与提醒，首版供本人和少量朋友使用，主线为 Windows、macOS 上的 Edge 扩展。新增费用必须为零，不开云、不注册微信、不做自动同步。微信与后端冻结。**纯规则、内存月历、文件规则与本地存储已签收，macOS 单系统 G1 有条件通过**（[ADR-29、30](docs/management/DECISIONS.md#mac-g1)），已有[调度原型](poc/edge/README.md)和[提醒方式实验](poc/edge-alert/README.md)，核心可计算，正式扩展入口尚未接入存储或外发。只有收到后续明确开发任务才开始对应实现。新会话不依赖旧聊天。

## 先读再领

1. 读 [README](README.md)、[PRD](docs/product/PRD.md)、[决策与未决问题](docs/management/DECISIONS.md)、[任务台账](docs/management/TASKS.md)及[协作手册](docs/agents/WORKFLOW.md)。检查 Git 状态、所在分支、现有变更、任务负责人和前置放行条件。
2. 按任务补读下表与[对应测试](docs/testing/TEST_PLAN.md)，写下任务号、需求号、允许路径和验证方式。未分派先向 PM 报告拟领取项，台账由 PM 单写。若需求冲突或涉及真实外发、费用、凭据而授权不足，报告阻塞并继续无冲突部分。

| 工作 | 补读 |
|---|---|
| 规划、审查、发布 | [路线](docs/management/ROADMAP.md)、[架构](docs/architecture/ARCHITECTURE.md)、[证据](docs/architecture/PLATFORM_LIMITATIONS.md) |
| 核心、契约、存储 | [架构](docs/architecture/ARCHITECTURE.md)、[模型](docs/architecture/DATA_MODEL.md)、[通知](docs/architecture/NOTIFICATION.md) |
| 界面与交互 | [界面](docs/design/UI_UX.md)、[模型](docs/architecture/DATA_MODEL.md)、[架构](docs/architecture/ARCHITECTURE.md) |
| 微信、Edge、云或 PoC | [证据](docs/architecture/PLATFORM_LIMITATIONS.md)、[通知](docs/architecture/NOTIFICATION.md)、[模型](docs/architecture/DATA_MODEL.md)、[路线](docs/management/ROADMAP.md) |
| 验证 | 被测模块上述路径、[测试门槛](docs/testing/TEST_PLAN.md) |

## 不可破坏的约束

- 业务规则只以 PRD 的 R1～R7 为准。北京时间、一天一班次、未设置不等于休息、每个打卡点独立。缺失查明天至第 5 天任一缺口，每检查日最多一条。休息只抑制打卡。修改后复核，不重发未知结果。防重只限本端；手机和电脑各发一次符合预期。导入文件不得携带发送记录。
- 仅提醒，禁止代打卡、考勤对接、无关功能、强制注册或默认同步。未经验证不承诺后台、长期订阅、准点或全局去重。禁止强制授权、规避平台限制、记录密钥或真实排班。
- 采用小型单仓、严格 TypeScript、原生端。packages/core 是纯规则，显式注入时钟，不读平台全局。apps/edge、apps/miniprogram 实现各自界面与适配，services/wechat 当前不实现。tests 存跨端验证，poc 存隔离实验。计划路径见架构文档，当前勿预建空壳。
- 使用可读英文标识、显式错误和边界校验，避免隐式本地日期、随意 any、吞错、无界重试及不必要依赖。保持最小变更，不夹带重构。遵循既有格式，文档为 UTF-8 简体中文、相对链接。没有真实命令时写验证步骤和缺口。

## 交付纪律

- 只改已分配路径，禁改他人改动和公共台账。分支、Worktree、目录锁、接口提案、版本迁移、评审按[协作手册](docs/agents/WORKFLOW.md)执行。公共契约先评审，再由唯一维护者改动并通知消费者。
- 行为变化同步提出权威文档与用例变更，未获文件所有权时将建议交给负责人。每次交付列需求、实际改动、已跑及未跑测试、平台限制、风险、回退和下一步。不能以模拟替代实测，不能自行标 DONE。
- 未经明确授权不提交、推送、发布、购买、上传真实数据、外发消息、清理用户工作区或修改系统策略。[T-33～35 已按原型范围签收](docs/management/ROADMAP.md#def-3405)。冻结 v0.2.2 和专项脚本。T-29 同样只读。Windows 基线继续暂缓。macOS 已补四项，限设备清醒、保留目标配置窗口、通知允许且无专注抑制。关窗、退出及休眠均可能延迟。受理不保证看到。
- [T-08～10 已签收](docs/management/reviews/CORE.md)。[T-36 与 T-30 已签收](docs/management/reviews/LOCAL.md)，写锁已释放。[T-03 限定签收](docs/management/ROADMAP.md#mac-next)。核对未提交工作树输入，隔离构建。契约仍以 [v1.0.0 登记](docs/management/reviews/T06_FREEZE.md)为准，原稿标题保留 draft.2。目标 v0.3.0 内部候选版。[T-11 已签收](docs/management/reviews/T11_R2.md)。[三视图已签收](docs/management/reviews/EDGE_R1.md)，按 [ADR-33](docs/management/DECISIONS.md#edge-batch) 仅 [T-17 定向返修](docs/agents/PROMPTS.md#worker-repair)，存储目录只读，只有 Worker 可接入。正式入口、manifest 与公共构建留给 T-24。Windows 暂缓，禁止宣称已发布。
