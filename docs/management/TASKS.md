# 开发任务台账

**Windows 主开发，v0.3.0 内部候选待复核。** [T-17 二轮签收](reviews/EDGE_R2.md)，T-13、15、18 保持签收。2026-12-22 13:39 北京时间，PM／集成自交接提交 `797d182` 领取 T-24，分支 `codex/t-24-edge-win`。独占 entry、manifest、Edge tsconfig、设置平台提示、scripts/build-edge.mjs、scripts/check-build.mjs、tests/edge/ 及候选构建。原模块和契约 v1.0.0 只读，T-02 恢复规划，Windows 未过 G1。[macOS G1 原条件](ROADMAP.md#mac-next)保持，微信、云端冻结。

本表是唯一状态源。PM 单写，领取和交接按[协作手册](../agents/WORKFLOW.md)。依赖为任务编号，默认需已验收；G1、G2 的条件见[路线图](ROADMAP.md)。建议角色不是已分配人。并行“可”只指前置满足且路径互斥；“串”指独占相应公共基线或集成阶段。路径均相对仓库根，尚未开工的目录按需创建。

状态只用 TODO（待开始）、IN_PROGRESS（进行中）、BLOCKED（阻塞）、IN_REVIEW（待审查）、DONE（已完成）。实际领取时 PM 在状态格追加负责人、分支、基线与领用时间，阻塞附原因和解锁人，完成附证据链接。取消的路径保留 BLOCKED 并注明替代决策，不虚记完成。

**v0.2.2 运行包冻结**（2026-12-18）。[T-33～35 已签收](ROADMAP.md#def-3405)，DEF-3401～3405 已关闭。本地归档 `codex/t-33-edge-alert` @ `f11e929`，本轮 PM 决策及新增样本见[当前工作区说明](ROADMAP.md#phase2)。[清单](../../poc/edge-alert/SHA256SUMS)自身 SHA-256 为 `04afc6d1ccf88e5e9741cb5a99e5e64c90944eb7a3113ed42e75646ee8f1b6c4`，覆盖全部 15 个运行文件。[专项脚本旧指纹](ROADMAP.md#pm-022)单独记录。T-35 写锁已释放。[专项脚本最终指纹与原型签收记录](ROADMAP.md#def-3405)已登记。

## 验证与契约

| 编号与任务 | 需求 | 优先级／建议角色 | 依赖／并行 | 主要写入范围 | 输入 → 实施要求与输出 | 验收标准 | 测试要求 | 状态 |
|---|---|---|---|---|---|---|---|---|
| T-29 共用 Edge 验证原型 | FR-003、FR-004、FR-005、NFR-002、NFR-005 | P0 Edge | 无／可 | poc/edge/ | R6、E1～E4 → 本地 MV3 样包、虚构计划、脱敏日志、安装复测说明 | 两系统可使用同一源码包，可核对到期、补发、点击、去重和下次唤醒，无云依赖 | TC-17、24～27、33、37 的原型自检，双系统证据另交 T-02、03 | DONE · Edge 原型负责人，PM 复核 2026-12-18，[验收记录](ROADMAP.md#t-29-review) |
| T-33 Edge 醒目弹窗原型 | FR-003、FR-004、FR-005、NFR-002、NFR-004、NFR-005 | P0 Edge | T-29／可 | poc/edge-alert/ | 在 v0.2.1 上增量修复 DEF-3404，低风险时一并处理 DEF-3403，交 v0.2.2 及校验清单 | 已核验时间持续可见，回执故障不误确认、不重发，双模式互斥，预览隔离 | TC-27 边界、TC-39～42、[故障矩阵](ROADMAP.md#alert-022)，旧版只读回归 | DONE · 原 Edge 负责人，2026-12-18，PM 签收 [v0.2.2 醒目弹窗实验](ROADMAP.md#def-3405)，保留平台限制 |
| T-34 提醒方式独立验收 | FR-003、FR-004、FR-005、NFR-002、NFR-004 | P0 验证 | T-33 交付可审查包／串 | docs/evidence/edge-alert-022.md（已交付只读） | 同一指纹 → 独立反例、分平台证据及回退建议 | 复验 DEF-3404、3403，回归 DEF-3401、3402，旧报告只读，不混入 G1 | TC-27 边界、TC-39～42、[故障矩阵](ROADMAP.md#alert-022) | DONE · 原独立 QA，2026-12-18，[第三轮 B](../evidence/edge-alert-022.md)及[Windows 用户反馈](ROADMAP.md#def-3405)按范围签收。未代签 G1 |
| T-35 修复专项脚本 DEF-3405 | FR-003、FR-005、NFR-002 | P1 Edge | T-34 第三轮报告已交付／串 | poc/edge-alert/receipt-test.mjs | QA 第 3、8、11、12 节 → 隔离写入、按键有界等待、关闭复核、失败现场及受控交错回归 | 第三键不被旧快照覆盖，未满足条件不能提前通过，保留所有原断言，15 个运行文件和清单不变 | TC-40～42，按[复跑条件](ROADMAP.md#def-3405)分组报告 | DONE · 原 Edge 负责人，2026-12-18，codex/t-33-edge-alert @ 2adb5bc 工作树，[PM 复核通过](ROADMAP.md#def-3405)，关闭 DEF-3405 |
| T-32 手机日历可行性 | FR-003、NFR-001、NFR-003、NFR-005 | P1 验证 | 无／可 | poc/calendar/、docs/evidence/calendar.md | 虚构 ICS → iPhone、Android 分别核对导入路径、提醒、重导及清理 | 每台设备区分本地与账号路径，真实响铃与限制有证据，无条件则标受限 | TC-38；不使用真实排班 | TODO |
| T-01 微信模板资格盘点 | FR-003、FR-004、FR-005 | P0 微信 | 无／可 | docs/evidence/wechat-eligibility.md | W2、目标主体及已有类目 → 分用途核对公共和已选模板、类型、字段、限制，输出脱敏矩阵 | 每用途有官方或后台证据、可用等级和缺口；无账号列阻塞，不借用类目 | TC-19 资格部分，复核来源日期 | BLOCKED · ADR-16，PM 重评后解锁 |
| T-02 Windows 后台验证 | FR-003、FR-004、NFR-001、NFR-002 | P0 Edge | T-29 同一构建／可 | docs/evidence/edge-windows.md | E1～E4 → 隔离验证单次闹钟、通知、关窗及恢复，留样本 | 进程状态、延迟、丢失及重建证据齐，给出放行建议 | TC-17、22、24～27、33，按系统采样 | TODO · 2026-12-22 恢复[独立实测计划](../evidence/edge-windows.md)，待采样 |
| T-03 macOS 后台验证 | FR-003、FR-004、NFR-001、NFR-002 | P0 验证 | T-29 同一构建／可 | docs/evidence/edge-macos.md | E1～E4 → 同口径验证退出、睡眠、通知中心和点击 | 记录系统版本、权限、受理与可见差别，不套用 Windows 策略 | TC-17、22、24～27、33，按系统采样 | DONE · 2026-12-20 T03-QA，[补证](../evidence/edge-macos.md)经 PM 复算并按 [ADR-29](DECISIONS.md#mac-g1) 限定签收，释放证据锁 |
| T-04 微信真机订阅闭环 | FR-003、FR-004、FR-005 | P0 微信 | T-01 有合规模板、环境及试发获准／可 | poc/wechat/ | 模板矩阵 → 逐模板点击、试发、撤回、耗尽及跳转，输出真机记录 | 证据区分单次与长期，可用用途和受限用途分别判定 | TC-16～19、21，受控账号 | BLOCKED · ADR-16，PM 重评后解锁 |
| T-05 云调度与成本验证 | NFR-002、NFR-003 | P0 云端 | T-01 有候选、测试预算获准／可 | poc/cloud/ | C1、C2 与模拟接收端 → 验证分钟触发、事务冲突、索引翻页、峰值耗时和用量 | 有实测偏差、并发唯一性、计费估算和停用步骤，测试资源已停 | TC-24、29、30，模拟 20 轮 | BLOCKED · ADR-16，PM 重评后解锁 |
| T-06 冻结首版契约 | FR-001、FR-002、FR-003、FR-004、FR-005、NFR-001、NFR-002、NFR-003、FR-007、NFR-005 | P0 核心 | T-29、T-33～35、T-03 清醒调用子项及 ADR-21／串 | docs/architecture/ 内 ARCHITECTURE.md、DATA_MODEL.md、NOTIFICATION.md | R1～R7、原型证据 → 提案列端口、版本、错误、可复算样例及回退，评审后冻结 | 事件键和日期可复算，冲突和防重无歧义，Edge 消费方、独立审查及 PM 核准 | 桌面推演 TC-10、13、22、24、27、34～37、39～42 的契约部分 | DONE · 2026-12-20 原架构负责人，独立复验 B，Edge 接收，PM [核准 v1.0.0](reviews/T06_FREEZE.md)。DEF-0601、0602 契约问题关闭，写锁释放 |
| T-07 工作区初始化 | NFR-004 | P0 核心 | T-06／串 | [限定构建文件与契约目录](../agents/PROMPTS.md#t07) | 冻结契约 → 最小 TS 工作区，记录实际命令给 PM | 核心和 Edge 最小入口独立构建，运行时无跨端全局依赖 | 干净安装、类型检查、Edge 入口加载冒烟，TC-33 静态检查 | DONE · 2026-12-20 原 Core 工程负责人，独立 QA B，PM [复跑签收](reviews/T07.md)。manifest 已归还 Edge，初始化写锁释放 |

## 共享规则与原生端

| 编号与任务 | 需求 | 优先级／建议角色 | 依赖／并行 | 主要写入范围 | 输入 → 实施要求与输出 | 验收标准 | 测试要求 | 状态 |
|---|---|---|---|---|---|---|---|---|
| T-08 北京日期运算 | NFR-001、FR-002、FR-004 | P0 核心 | T-07／串 | packages/core/calendar/date/ 及[同批构建、测试清单](../agents/PROMPTS.md#core-batch) | 固定时钟 → 日期转换、月格、加日和窗口金样 | 跨年闰日及境外设备输出相同 | TC-06、16、22、23，三时区及 [DEF-0701](reviews/T07.md) | DONE · 2026-12-20 原 Core 负责人，PM [签收北京日期及 DEF-0701](reviews/CORE.md)，仅纯规则 |
| T-09 班次和排班变更 | FR-001、FR-002、FR-003 | P0 核心 | T-08 自验通过／同批独立模块 | packages/core/calendar/roster/ | 快照与编辑意图 → 初始化、校验、循环、历史解析与差异 | 禁止重复时间和悬空引用，过去版本不变，连点有序 | TC-01～07、10～11，含 [DEF-0704](reviews/T07.md) | DONE · 2026-12-20 原 Core 负责人，PM [签收班次、排班及 DEF-0704](reviews/CORE.md)，仅纯规则 |
| T-10 通知候选计算 | FR-003、FR-004、NFR-001、NFR-002 | P0 核心 | T-08 自验通过／同批独立模块 | packages/core/reminders/ | 契约投影和时钟 → 到期集、下一时刻、键与过期原因 | 未变点保留起点，五日缺口和两种键独立，纯函数可重放 | TC-08～16、22～24、27、39 纯规则及排班联测 | DONE · 2026-12-20 原 Core 负责人，PM [签收候选、复核及联合测试](reviews/CORE.md)，仅纯规则 |
| T-36 月历与班次内存预览 | FR-001、FR-002、FR-003、FR-004、NFR-001、NFR-004 | P0 Edge 视图 | T-08～10／可与 T-30 并行 | [视图及独立预览目录](../agents/PROMPTS.md#preview-batch) | 共享规则与 UI_UX → 本地可点月历、班次编辑、下一打卡和缺口展示，内存适配 | 可操作、有预览警示、刷新重置、无持久化及权限，T-13、15 可复用 | TC-01～07、09、13、16、22、32 的前台部分，模拟失败与窄屏键盘 | DONE · 2026-12-20 原 Edge 负责人，PM [签收内存预览](reviews/LOCAL.md)，写锁释放，UX-36-01 交 T-13 |
| T-11 Edge 写入与恢复 | FR-002、NFR-002、NFR-003 | P0 Edge | T-07、G1 Edge／可 | apps/edge/store/ | 契约快照 → 单写队列、版本校验、异常隔离与恢复 | 旧写入不覆盖，恢复不回退防重，持久化失败可见 | TC-03、04、07、10、15、24、28、30，验证[稳定读取、提交保护、容量和耗时](reviews/T06_FREEZE.md)，消息来源检查交 T-17 | DONE · 2026-12-21 15:19 PM [签收第二轮](reviews/T11_R2.md)，DEF-1101、1102 及 1103 存储侧关闭，原 Edge 存储负责人释放写锁 |
| T-12 微信本地存储 | FR-002、NFR-002、NFR-003 | P0 微信 | T-07、G1 微信／可 | apps/miniprogram/store/ | 契约快照 → 本地安全切换、损坏保护、待提交状态 | 离线重开不丢，旧回执不清最新版本，无云时无上传 | TC-07、20、28、30 | BLOCKED · ADR-16，PM 重评后解锁 |
| T-13 Edge 月历操作 | FR-002、NFR-004 | P0 Edge | T-09、T-11／可 | apps/edge/views/calendar/ | 月格、写入端口 → 弹窗与独立页共享月历，键盘及路由定位。优先复用 T-36 视图，替换内存适配 | 首页、回今天、点按反馈、失败回滚和只定位均可复现 | TC-05～07、16、32，含 [UX-36-01](reviews/LOCAL.md) | DONE · 2026-12-21 22:25 Edge-13 [PM 模块签收](reviews/EDGE_R1.md)，释放写锁，端内接入留 T-24，UX-36-01 关闭 |
| T-14 微信月历操作 | FR-002、NFR-004 | P0 微信 | T-09、T-12／可 | apps/miniprogram/pages/calendar/ | 月格、写入端口 → 原生触屏月历与页面参数校验 | 窄屏可点，切月不改排班，后台返回更新今天 | TC-05～07、16、32 | BLOCKED · ADR-16，PM 重评后解锁 |
| T-15 Edge 班次编辑 | FR-001、NFR-004 | P0 Edge | T-09、T-11／可 | apps/edge/views/shifts/ | 班次差异 → 表单、时间增删改和引用引导。优先复用 T-36 视图，替换内存适配 | 内置保护、空班次、冲突与影响预览可用 | TC-01～04、32，含 [DEF-0704](reviews/T07.md) | DONE · 2026-12-21 22:25 Edge-15 [PM 模块签收](reviews/EDGE_R1.md)，释放写锁，端内接入留 T-24 |
| T-16 微信班次编辑 | FR-001、NFR-004 | P0 微信 | T-09、T-12／可 | apps/miniprogram/pages/shifts/ | 班次差异 → 原生时间选择、短标编辑和删除流程 | 同一金样与 Edge 一致，取消无写入 | TC-01～04、32 | BLOCKED · ADR-16，PM 重评后解锁 |

## 通知、集成与发布

| 编号与任务 | 需求 | 优先级／建议角色 | 依赖／并行 | 主要写入范围 | 输入 → 实施要求与输出 | 验收标准 | 测试要求 | 状态 |
|---|---|---|---|---|---|---|---|---|
| T-17 Edge 后台调度 | FR-003、FR-004、NFR-002 | P0 Edge | T-10、T-11／可 | apps/edge/worker/（含权限提案，正式 manifest 由 T-24 接入） | 到期集 → 顶层监听、单闹钟恢复、认领后按 R6 选渠道及点击路由 | 退出恢复不重发，下一点不因前点异常丢失，权限最小 | TC-08～16、24～27、33、39～42，含[QA-03、06 与 T06-R2-01、02](reviews/T06_FREEZE.md)，含 [DEF-1103 历史保护](reviews/T11_R1.md)、[DEF-0703](reviews/T07.md) | DONE · 2026-12-22 PM 独立[复验](reviews/EDGE_R2.md)，DEF-1701、1702 关闭，释放 Worker 锁，T06-R2-02 仍受限 |
| T-18 Edge 提醒设置 | FR-004、FR-005、NFR-004 | P0 Edge | T-10、T-11／可 | apps/edge/views/settings/ | 设置状态 → 两开关、打卡提醒方式、弹窗声音、效果预览和系统排障提示 | 关闭立即重算，拒绝可排班，误报送达为失败 | TC-15、17、20、32、39～42 | DONE · 2026-12-21 22:25 Edge-18 [PM 模块签收](reviews/EDGE_R1.md)，释放写锁，端内接入留 T-24 |
| T-19 云计划提交与停用 | FR-003、FR-005、NFR-003 | P0 云端 | T-10、G1 云／可 | services/wechat/plan/ | 最小投影 → 可信身份、条件写、回执、停止删除和到期清理 | 空表不能静默覆盖，冲突可识别，跨用户拒绝，删除无残留 | TC-20、28、30～31 | BLOCKED · ADR-16，PM 重评后解锁 |
| T-20 云到期认领 | FR-003、FR-004、NFR-002 | P0 云端 | T-19／可 | services/wechat/dispatch/ | 索引计划 → 定时分页、版本复核、唯一认领和积压告警 | 并发单一认领，同刻不漏另一类，重启不越过积压 | TC-08～15、24、27、29，模拟发送 | BLOCKED · ADR-16，PM 重评后解锁 |
| T-21 微信模板发送 | FR-003、FR-004、FR-005、NFR-002 | P0 云端 | T-07、G1 云／可 | services/wechat/sender/ | 获准字段与认领 → 模板映射、跳转和错误分类 | 仅服务端访问秘密，超时不重放，失败状态可反馈 | TC-16～19、21、24、30 | BLOCKED · ADR-16，PM 重评后解锁 |
| T-22 微信提醒设置 | FR-004、FR-005、NFR-003 | P0 微信 | T-10、T-12／可 | apps/miniprogram/pages/settings/ | 可用等级和开关 → 主动授权、状态与应用内降级视图 | 无模板无误导按钮，拒绝不阻塞，前台能查看缺口 | TC-12～19、30、32 | BLOCKED · ADR-16，PM 重评后解锁 |
| T-23 微信计划提交适配 | FR-003、FR-005、NFR-002、NFR-003 | P0 微信 | T-12、T-19、T-22／可 | apps/miniprogram/subscription/ | 本地变更与授权 → 最小投影、重连合并、停用确认、冲突提示 | 断网明确旧计划风险，回执匹配，删除和重新绑定有确认 | TC-18～21、28、30～31 | BLOCKED · ADR-16，PM 重评后解锁 |
| T-24 Edge 端内集成 | FR-001、FR-002、FR-003、FR-004、FR-005、NFR-004、NFR-005 | P0 Edge | T-13、T-15、T-17、T-18／可 | apps/edge/ 下的弹窗与独立页入口、manifest、tests/edge/，构建与产物检查需 PM 另授锁 | 各独立组件 → 串接编辑、通知和返回月历，产出候选包 | 优先 Windows 从首次排班到点击通知贯通及最小权限复核，macOS 单独验收 | TC-01～17、25～28、32～33、37，含[大账本排队延迟](reviews/T11_R1.md) | IN_REVIEW · 2026-12-22 13:53 PM／集成交[候选包与 Windows 记录](reviews/T24_WIN.md)，保留表首集成锁，待非作者复核。2026-12-22 14:05～14:20 PM [Windows 可靠性专项](../evidence/edge-windows.md)，两次横幅用户确认，退出恢复和再次启动防重通过。候选包只读，释放 tests/edge/ 专项锁 |
| T-25 微信端内集成 | FR-001、FR-002、FR-003、FR-004、FR-005、NFR-003 | P0 微信 | T-14、T-16、T-22，云版另需 T-20、T-21、T-23／可 | apps/miniprogram/ 下的应用配置和页面注册入口、tests/wechat/ | 已批准能力等级 → 串接页面、云回执或本地提示，产出体验版 | 真实可用范围与文案相符，不可用渠道无后台承诺 | TC-01～21、28～32 按等级执行 | BLOCKED · ADR-16，PM 重评后解锁 |
| T-30 排班文件格式与迁移 | FR-007、NFR-001、NFR-003 | P1 核心 | T-06、T-09、T-10／可 | packages/core/transfer/ 及[限定构建和测试文件](../agents/PROMPTS.md#transfer-batch) | 文件金样和 R7 → 编解码、校验及预览差异，验证文件体积、嵌套深度限制 | 正反向转换保留休息与空班次，冲突不覆盖，无敏感状态 | TC-34～36，含 [DEF-0702](reviews/T07.md) | DONE · 2026-12-20 原 Core 负责人，PM [签收文件规则](reviews/LOCAL.md)，DEF-0702 核心问题关闭，写锁释放 |
| T-31 Edge 手动导入导出 | FR-007、NFR-002、NFR-003 | P1 Edge | T-24、T-30／串 | apps/edge/views/settings/、apps/edge/worker/、tests/edge/ | 差异预览 → 选文件、确认、原子提交、重算与取消 | 两系统往返可用，失败无部分写入，重导不重复提醒 | TC-34～37，含 [DEF-0702 端到端回归](reviews/LOCAL.md) | TODO |
| T-26 单步撤销 | FR-006、FR-002 | P1 核心协调 Edge | 对应端集成后／串 | packages/core/calendar/roster/、已放行端月历 | 最近编辑差异 → 条件逆向编辑，复用保存和重算 | 仅最后一步有效，不撤回已发，不覆盖后续写入 | TC-07、10～11，双系统复验 | TODO |
| T-27 发布回归 | FR-001、FR-002、FR-003、FR-004、FR-005、FR-006、NFR-001、NFR-002、NFR-003、NFR-004、FR-007、NFR-005 | P0 验证 | G2／串 | tests/regression/、docs/evidence/qa/ | 候选版本 → 规则金样和差异矩阵、缺陷与复测证据 | 逐端出具放行或阻断意见，所有限制有降级证据 | TC-01～42，含[QA-06 交错与 T06-R2 两项回归](reviews/T06_FREEZE.md)，分列未纳入项及平台条件 | TODO |
| T-28 发布准备审查 | FR-005、NFR-002、NFR-003、NFR-004、NFR-005 | P0 PM | T-27 对应端放行／串 | docs/management/、README.md、AGENTS.md | 回归结论 → 本地安装、版本升级、备份、停用卸载、零费用复核和回退演练 | 不含未验证承诺，列出版本、责任人与风险，实际发布另行授权 | 复核 TC-17、20、24～28、30、33～37 的适用分支 | TODO |

T-27、T-28 对 Windows、macOS 按批准范围分别登记状态、证据和适用能力。某一端可凭本端 T-27 放行记录进入 T-28，其余端继续原状态。台账总状态在仍有进行中或待审查的分项时分别为 IN_PROGRESS 或 IN_REVIEW，仅剩阻塞时为 BLOCKED，批准范围全部验收后才为 DONE。未纳入的 P1 和微信冻结路径单列，不得记为测试通过。
