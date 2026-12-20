# 架构与技术选型

**T-06 · v1.0.0-draft.2 · 待独立复验，2026-12-20。** 尚未冻结或实现。先读[产品规则](../product/PRD.md)和[平台证据及费用](PLATFORM_LIMITATIONS.md)。架构只定义职责与依赖，[模型](DATA_MODEL.md)拥有字段，[通知设计](NOTIFICATION.md)拥有调度协议。

## 方案选择

| 维度 | A 纯本地独立（当前推荐） | B 本地优先，微信按需接云（冻结） | C 统一服务和跨端同步 |
|---|---|---|---|
| 技术可行性 | 两端排班可行，微信后台缺执行者 | Edge 独立，微信受模板与授权约束 | 还需绑定身份、冲突处理和解绑 |
| 开发复杂度 | 低 | 中，新增微信投影和定时函数 | 高，双向同步、鉴权和多端迁移 |
| 提醒可靠性 | Edge 受进程限制，微信仅打开可见 | 微信云端独立于小程序，仍可能耗尽授权 | 可统一协调渠道，依然受系统与微信限制 |
| 用户体验 | 各自录入，P1 通过文件迁移 | 无注册，微信需订阅，两端分别设置 | 一次排班，多端一致需要解决离线冲突 |
| 部署成本 | 首版仅本地构建和受控加载 | A 加云环境、索引和凭据 | B 加绑定服务和安全运维 |
| 运营成本 | 无自有在线服务 | 套餐、执行、数据库、网络和监测 | 再加持续读写、备份和账号支持 |
| 维护成本 | 低但功能有缺口 | 中，故障可隔离 | 高，任一协议变更影响两端 |
| 平台限制 | 微信挂起，Edge 退出 | 模板资格、频率、系统通知 | 同 B，且扩展要网络权限 |
| 扩展能力 | 适合单端工具 | 共享规则可复用，后续可增绑定 | 适合确有跨端协作需求时 |

选择 A。首版只有 Edge 扩展与本地规则，不部署云环境。两台电脑通过版本化 JSON 手动迁移，手机日历仅评估静态时间点。按[最新决策](../management/DECISIONS.md)，方案 B 仅保留为历史备选，云试用不能证明正式运营免费。C 暂无同步需求。见[费用和平台依据](PLATFORM_LIMITATIONS.md)。

## 边界和数据流

```mermaid
flowchart TD
  E[Edge 月历与设置] --> W[MV3 Service Worker]
  W <--> L[本地快照适配]
  W <--> A[alarms]
  W --> N[系统通知]
  W <--> P[醒目弹窗及回执]
  W -. 依赖 .-> C[共享 TypeScript 规则]
  E <-->|手动迁移 P1| F[本地 JSON 文件]
  E -. 可行性实验 .-> I[独立 ICS 日历事件]
```

1. 端内界面从本地已提交版本读取，产生带基准版本的编辑意图。共享层负责校验、班次切换、日期、窗口判定、候选计划和去重键，不接触 I/O、网络、DOM、平台全局或系统时钟。适配层显式传入时间。相同输入必须得到相同结果。
2. Edge 用原生 HTML、CSS 和编译后的 TypeScript，弹窗与通知打开的独立扩展页复用视图。Worker 串行处理保存和通知认领，界面不直接写入。以 storage.local 为候选，须满足[跨代写入条件](#storage)，alarms 仅作唤醒提示。无网页注入和全站权限。
3. P1 文件适配层只负责选择、下载和预览，核心负责校验与计算差异，确认后交 Worker 单写提交。日历导出实验只在隔离目录运行，不能读取真实用户数据。
4. 用轻量 TypeScript 工作区隔离核心与 Edge。先验证 Worker 和页面独立加载，不引入跨端 UI 框架、微服务或运行时云 SDK。后续平台复用纯函数和契约测试。

## 模块与消费方

以下是[台账](../management/TASKS.md)中的**未来路径**。表中名称表示操作及数据边界，按需导出纯函数或在端内调用，无需为每行创建类、注入容器或独立包。严格 TypeScript 中输入只读，未知 JSON 和消息先收窄再使用。预期失败返回带 `code` 的错误分支，可附字段路径或冲突日期，不能用空数组冒充成功。

| 纯核心路径与任务 | 输入 → 输出、错误及消费方 |
|---|---|
| packages/core/contracts/ · T-07 | 只定义[字段、版本与联合类型](DATA_MODEL.md)，供日期、排班、提醒和 Edge 编译使用。无初始化副作用、平台类型或通用存储接口 |
| packages/core/calendar/date/ · T-08 | Instant → 北京日，DateKey 与 TimeKey → 到期毫秒，日期与整数偏移 → 新日期，D → 五个有序日期。年月与北京今天 → 周一开头、整周补空格的月格（日期或 null，今天按相等判定）。非法或溢出返回 INVALID_DATE / INVALID_TIME。供两个规则模块与月历使用 |
| packages/core/calendar/roster/ · T-09 班次 | 首次初始化或班次新增、替换、删除意图与提交时刻 → 班次版本、受影响的今天及未来日期。重复值 INVALID_SHIFT，受保护项 PROTECTED，仍被使用 IN_USE 并附数量和最近日期。供管理页、排班和 P1 迁移使用 |
| 同上 · T-09 排班 | 日期循环、指定班次、清空或班次变更 → 新排班与分钟差异，日期查询 → 未设置或对应版本。过去写入 READ_ONLY_DATE，无效引用 INVALID_REFERENCE。向月历返回已提交视图，向调度提供投影 |
| packages/core/reminders/ · T-10 候选 | Plan、处理过的键、now → [到期集、排除原因、nextAt 与 nextCheckinAt](NOTIFICATION.md#compute)。无效投影 INVALID_PLAN，禁止按空表运行。Worker 用 nextAt 唤醒，月历只用 nextCheckinAt 显示下次打卡 |
| 同上 · T-10 事件 | 业务日、类型、打卡分钟 → EventKey。单个原候选与最新计划、时钟 → 仍有效的内容或失效原因。只判定键和资格，防重落盘由 Worker 负责 |
| packages/core/transfer/ · T-30（P1） | 已校验快照与北京日 → 白名单文件。文件文本、快照与北京日 → [预览差异或 INVALID_FILE / UNSUPPORTED_VERSION](DATA_MODEL.md#transfer)。供 T-31 使用，不访问文件系统 |

| Edge 原生路径与任务 | 输入 → 输出、错误及消费方 |
|---|---|
| apps/edge/views/ · T-13、15、18 | 已提交视图与用户动作 → 带基准的编辑意图或只读查询。分开显示待保存、已提交和失败，拒绝迟到旧响应。选模式、查询权限和预览分开，不持有发送权 |
| apps/edge/store/ · T-11 | 冷启先确认旧写终结，再读取已验证快照或可信首次未初始化。按最新存储基准替换 → 已提交版本或 CONFLICT / WRITE_FAILED / WRITE_UNKNOWN。损坏 CORRUPT，未知版本只读，按[恢复约束](DATA_MODEL.md#snapshot)阻断调度 |
| apps/edge/worker/ · T-17 | 顶层事件、界面意图、平台回执 → 按[消息类别](NOTIFICATION.md#messages)串行读改写、调度、状态与路由。端内时钟每次返回 Instant。Worker 另行生成数据集、班次及会话标识，按需向核心传值。时间异常 CLOCK_ERROR 时暂停相关提交与调用 |
| 同上 · 闹钟 | Worker 传入下一绝对毫秒或 null → 对账后替换或撤销一个命名闹钟，回读登记结果。ALARM_FAILED 保留待恢复提示，回调只要求重算 |
| 同上 · 系统通知 | 查询权限 → 允许、拒绝或未知。认领后的键、脱敏内容与目标 → 一次调用的受理、明确失败或未知。NO_GRANT 不调用。点击把键交 Worker 查目标 |
| apps/edge/worker/ 与 apps/edge/views/ · 醒目弹窗 | 已认领打卡点、窗口上下文 → 新建或合并，返回窗口绑定或失败、未知。页面按键回报渲染、播放、确认，失配 STALE，按[弹窗协议](NOTIFICATION.md#popup)复核。展示故障留应用内原因 |
| apps/edge/views/settings/ 与 apps/edge/worker/ · T-31（P1） | 用户选文件或请求导出 → 本地读取或保存、预览、确认后一次提交。取消无写，文件 I/O 失败留原数据，版本变化要求重新预览 |

模块测试随模块维护，tests/ 留给跨模块金样与故障复现，poc/ 仅作隔离实验。apps/miniprogram/ 与 services/wechat/ 继续冻结，不建占位工程。

### T-09 与 T-10 的交接

1. T-09 的编辑输入为已验证的 `shifts`、`schedules`、意图及 `commitAt`。新增传入端内生成的唯一 id 和可编辑定义，替换传 id 与完整可编辑定义（名称、标识、颜色、时间），删除传 id。日期操作传 date，指定时另传 shiftId。以 type 区分 createShift、replaceShift、deleteShift、cycleDate、assignDate、clearDate，班次的可编辑字段与 id 同层。返回替换后的 shifts、schedules 与 changes，后者按日升序，每项为 date 与 added、retained、removed 三个升序 TimeKey 数组。名称等变化也列出受影响日期，无变化返回空差异。首次初始化单独从 R2 生成三项。设置开关由 Worker 按模型更新。核心不分配存储 revision，也不改账本。
2. 在同一已提交快照上，T-09 将排班与设置投影为 [Plan](DATA_MODEL.md#plan)，Worker 从同一版本的 records 提取键列表，连同显式 now 交给 T-10。未提交的差异只供预览。到期项逐键回到 Worker 复核与认领，提交后用新版本重新计算。不能从一次增量差异猜测完整五日窗口。
3. 两模块只依赖 contracts 与 T-08，互不导入。T-09 用[完整快照和预期投影](DATA_MODEL.md#plan)断言输出，T-10 直接取该投影和[预期计算](NOTIFICATION.md#compute)重放，既不需要真实存储也不需要另一个模块先合入。集成时再串起编辑、模拟认领和重算。

用同一快照复算一次编辑。输入取模型中的 demo 版本 7，提交时钟 1797552001000（08:00:01），把晚班分钟改成 08:00 与 08:05。

```json
{"type":"replaceShift","id":"late","name":"晚班","label":"晚","color":"orange","times":[{"at":"08:00"},{"at":"08:05"}]}
```

T-09 追加 late v2，effectiveAt 等于提交时钟，仅 18 日 minutes 变为 08:00（1797548400000）、08:05（1797552001000），其余排班和旧版本保持原样。预期 changes 如下。

```json
[{"date":"2026-12-18","added":["08:05"],"retained":["08:00"],"removed":["17:00","19:00","23:00"]}]
```

落盘至 8，以同一时刻重投影，T-10 仅返回原 08:00 到期，nextAt 与 nextCheckinAt 均为 08:05（1797552300000）。模拟认领至 9 后该键只出现在 excluded，下一点不变。若编辑未提交，仍用 7 的 17:00 作为下一点。

## 版本与交接

提案覆盖 [FR-001～005、FR-007、NFR-001～003、NFR-005](../product/PRD.md)。相对原建议，拆清日期与排班接口，补齐连续生效、并发写、窗口回执及文件冲突样例。契约发布版本、本地 schemaVersion、文件 formatVersion 和单次写入 revision 各自独立。无正式旧库，T-29、T-33 存储不作为升级来源。

按[协作手册](../agents/WORKFLOW.md)先交非作者复算[测试计划](../testing/TEST_PLAN.md)并从 Edge 消费方审查，PM 核准后才能冻结并通知消费者。退修只撤换本次提案差异。T-07 获分派后仅建严格类型、最小工作区和独立 Edge 构建入口，验证干净安装、类型、构建、最小测试、隔离加载及 TC-33 静态项。T-08 后分别安排 T-09、10。[ADR-20、21](../management/DECISIONS.md#phase2)未放行 G1 或 T-11。

### 首轮返修范围

按[首轮裁决](../management/reviews/T06_DRAFT1.md)和 [ADR-22、23](../management/DECISIONS.md#t06)增量修订。R4、R5 的[生效边界](NOTIFICATION.md#time-cases)已由 PM 核定。本地 schemaVersion 与文件 formatVersion 仍各为 1，文件白名单不变。

| 消费方 | 本轮交接 |
|---|---|
| T-07、T-11 | 按[合法记录组合](DATA_MODEL.md#states)分别做类型约束和运行时校验。T-11 另验跨代顺序、容量、写入耗时及真实中断 |
| T-09、10、13、15、18 | 编辑与设置沿用完整基准，保存按最终写入发起时刻生效。T-10 分开输出两种下一时刻，月历不展示检查为打卡 |
| T-17、27 与 QA | 复验单键回执、多键确认和跨代恢复上限。QA-06 延至专项与回归，首次相关测试前由 QA 同步测试计划。按完整键逐次等待读取明确为真，验证负向超时，核对存储、窗口、会话、页面、播放和下一闹钟，保留 [T-35 两组交错](../management/ROADMAP.md#def-3405)及失败后独立读取的变更与堆栈 |
| T-30、31 | 文件大小与嵌套深度限制由 T-30 实现验证。T-31 确认仍需完整基准，回执也可令预览失效 |

<a id="storage"></a>
### DEF-0602 · 存储适配层的最低保证

同一配置文件只用一个权威存储和一个 Worker 写入口。每代启动先关闭写入和外发，排队接收入口事件。适配层必须能完成以下两步，任一步证据不足均按[未决写入矩阵](DATA_MODEL.md#recovery)隔离。

1. **取得稳定读数。** 首次使用和写结果不明后，在同一存储范围内等所有在先写入提交或中止，并排除旧代继续从旧基准写入。读到最后完整提交的快照，校验结构与账本。成功才开放队列，按最新时钟重新计算。正常冷启不要求上代留下“干净退出”标记。
2. **保护每次提交。** 从读取最新值、核对 (datasetId, revision) 到整值提交，要么具有可证明的独占顺序，要么由存储在同一原子操作内条件更新。旧基准必须失败，成功的认领不能被迟到的旧写覆盖。发起写入、单个请求成功及外部调用成功分别记账，外部调用永远在存储提交之后。

**官方依据与限制（2026-12-20 核读）。** [Microsoft Edge 支持表](https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/api-support)列出 MV3 storage。[Chrome StorageArea](https://developer.chrome.com/docs/extensions/reference/api/storage/StorageArea)说明 get、set 和 Promise 结果，[Worker 生命周期](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)说明全局状态会随终止丢失。这些资料未给出跨 Worker 的 get 排空旧 set、条件替换或断电持久保证。不能把普通 get、onChanged 或一次成功复测当成这两步的证明。

**T-11 待验证。** 只有取得目标 Edge 对旧代停止提交、在先 set 全部终结后才返回最新值、整值提交不撕裂且已确认认领可跨重启保留的可靠依据，并通过交错和中断验证，才可用 storage.local 实现上述顺序。测试需挂起 A 的写，让 B 冷启，分别释放为提交、中止及持续未决，核验 B 首次获准的读数、占键和调用次数。有限样本无法建立缺失的顺序保证。证据不足则禁用该写路径，不能靠加长等待放行。

**可复核的原生备选，须经 PM 评审。** 若前提不成立，T-11 可评估扩展本地 IndexedDB 单对象仓、单快照键。依据 [W3C IndexedDB §2.7.1～2.7.2](https://www.w3.org/TR/IndexedDB-3/#transaction-scheduling)，同仓重叠读写事务按创建顺序独占，提交全成或全不成。冷启开启同仓 readwrite 事务读取，待事务 complete 且快照合法才采用读数。每次修改在新的同仓 readwrite 事务内重读、比较、更新，等事务 complete 才报成功，abort 为未提交。即使旧请求晚建事务也须在事务内重验基准，禁止脱离事务写回旧副本。事务中不等平台调用。仍须验证目标 Edge 扩展环境、跨连接顺序、持久性和异常恢复，strict 仅是持久性提示。不得自动切库、双写或以空库接替未决旧库。整库被外部替换为合法旧副本仍可能无法识别。

## 部署、故障与隐私

- 首版由两系统加载相同的可信本地扩展目录，使用独立测试配置文件。先本人试用，后小范围验证，不要求上架。版本变更记录构建标识，更新前备份，回退不得清空防重记录。禁用扩展即停止后续本地调度。
- 优先排查后台延迟、过期计划、重复、清除数据及导入冲突。仅本机脱敏诊断，不采集身份、定位、页面访问或考勤结果。每位朋友独立安装，严禁捆绑个人排班或共享凭据。导出文件是明文，提示用户自行保管。
- 微信和云服务不进入本版依赖、构建或验收。历史设计见[预留通知协议](NOTIFICATION.md)和[数据字典](DATA_MODEL.md)。若需重新评估，先验证持续零费用、账号资格及数据边界。
