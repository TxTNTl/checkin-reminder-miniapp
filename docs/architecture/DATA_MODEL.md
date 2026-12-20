# 数据字典与一致性

**T-06 · v1.0.0-draft.2 · 待独立复验。** 未冻结。对应 [FR-001～005、FR-007、NFR-001～003](../product/PRD.md)。下表每行按“字段、类型、必填与缺省、约束与含义”解释。必填无默认值用“必填，传入”表示。示例全为虚构片段，不含真实凭据。

## 公共约定

- DateKey 为补零的 YYYY-MM-DD 字符串，校验真实公历日并往返比对。TimeKey 为 HH:mm，00:00～23:59。Instant 为安全整数 UTC Unix 毫秒。用北京日历分量和固定偏移转换，不用设备本地构造器解释裸日期。2026-12-18 08:00 北京时间等于 2026-12-18T00:00:00Z。
- integer 均为安全整数，计数与版本非负。对象只接受列明字段。默认值用于新建，读取时不得用默认值掩盖缺项。数组为空写 []。字符串按去首尾空白、Unicode NFC 后精确比较，区分大小写。标识按可见字素簇计，不能只含空白或控制符。日期、时间、ID 与常量须原样合法，不自动纠正。
- 本地对象遵循 schemaVersion，派生对象、消息和错误遵循契约版本，文件另有 formatVersion。旧草案、实验存储均无正式兼容承诺。下文示例彼此独立，完整联算见 [Plan 样例](#plan)。

<a id="snapshot"></a>
## LocalSnapshot · 每个 Edge 配置文件一份

| 字段 | 类型 | 必填与缺省 | 约束与含义 |
|---|---|---|---|
| schemaVersion | integer | 必填，1 | 未知版本禁止写入和调度 |
| datasetId | string | 必填，首次生成 | 非空、不复用的本地代号，清除重建时更换，隔离旧消息，不标识用户 |
| revision | integer | 必填，初始化为 0 | 同数据集每次有效持久提交加 1，含认领、回执和确认。同一批只增一次，无变化不增。不可回绕 |
| shifts | Shift[] | 必填，R2 三项 | 含历史，按 order、version 升序 |
| schedules | Schedule[] | 必填，[] | 按 date 升序，日期唯一 |
| settings | Settings | 必填，初始化默认值 | 两类开关独立 |
| records | NotificationRecord[] | 必填，[] | EventKey 唯一，包含未决认领和无缺口结论，不随改排删除 |
| recoveryAt | Instant | 可选，初始省略 | 当前故障链已占用一次[短期恢复](NOTIFICATION.md#alarm)的目标时刻。仅本地使用，过点不自动清除，不进入 Plan 或文件 |

**两层校验。** Worker 在串行队列内先取得最新可信快照，按[消息类别](NOTIFICATION.md#messages)判断请求是否仍适用。编辑、设置与导入需匹配调用方的完整基准。单键回执匹配记录的不可变 revision，多键确认匹配窗口与集合。后两者不比较页面看到的全局版本。然后在最新快照上仅修改相应字段，校验完整结构、引用、分钟集合及账本。**所有实际写入**均用本次读出的 (datasetId, revision) 作存储基准，按[跨代条件](ARCHITECTURE.md#storage)保护至提交完成。存储冲突返回 CONFLICT，放弃拟写值，重新入队须从头校验。任何入口均不得强写，页面和测试不能直接提交整包。

**生效点。** commitAt 取队列内最终校验通过、紧邻发起最终写入的时刻，只有成功提交才生效。排队期间跨日按新日重验，不能采用点击、文件生成或返回时间。确认提交后用原 commitAt 与当前时钟复核，明确未提交保留旧计划。

<a id="recovery"></a>
### DEF-0602 · 跨 Worker 未决写入

先证明旧写已终结且不能覆盖后续提交，再采信完整读数。下表的“稳定读取”均要求[适配层两项保证](ARCHITECTURE.md#storage)。若上代请求内容已丢失，可采信稳定读取的当前状态继续工作，但不凭版本号向旧调用方补报成功或失败。若仍可能迟到覆盖，则没有稳定读数。存储结果与通知调用结果分别判断。

| 写入结论与可观察证据 | 读写、账本和外发 | 下一步及界面 |
|---|---|---|
| 已提交 COMMITTED。同一写入的终结成功凭据，或稳定读取与已知基准所对应的完整预期新值一致 | 使用最新合法快照，保留全部占键，可按新基准写入。仅本轮明确成功的原认领者可继续复核调用，重启或结果不明后查到 claimed 均不能接管 | 显示已保存，按原生效点重算未占键。遗留认领提示“提醒结果未知，不会重发” |
| 确定未提交 WRITE_FAILED。明确未发起、已终止且无写入效果的失败，或稳定读取仍为完整原值且不存在回退 | 沿用原快照及全部记录，可重新按当前基准写。失败的认领零调用，仍有效且未占键的事件必须重新认领成功才能调用 | 提示“保存失败，仍使用原计划”，重新读取、校验后再操作。失败的编辑不自动重放 |
| 仍未知 WRITE_UNKNOWN。超时、失联、终结依据缺失，或无法排除旧写覆盖 | 只能标注为未核实的只读查看，保留原件与所有可能占键。停止本数据集的写入、认领、展示调用和声音许可，已核验列表保留。禁止反写旧值、清账或换库绕过 | 提示“保存结果未明，编辑和提醒已暂停，可能错过提醒”。提供“重新检查”，仅重做稳定读取。证据充分且全量校验通过后才恢复，始终未知则维持隔离并交适配层排查 |

**TC-24、28、41 对照。** 假定 08:00 键原先不存在，A 从 7 发起含该键 claimed 的完整 8，写结果丢失后被回收。以下为互斥分支，除标明外 A 尚未调用。B 启动时不依赖 A 的内存。

| B 当时能取得的证据 | 唯一允许的处理 |
|---|---|
| 普通读取见 7，A 仍可能迟到 | WRITE_UNKNOWN。B 零写、零调用。否则 B 自写 8 后可能被 A 覆盖。即使换成 A 的普通改排写入，也不能冒险让其抹掉 B 的认领 |
| 随后 A 完成，稳定读取见 8 和 claimed，或 A 成功但回执丢失 | 采用 8，键保持占用，B 调用 0 次。若 A 已调用才崩溃，合计仍为 1 次。若 8 仅含改排，按 8 重算，仍合格且未占键才可认领至 9 |
| A 已明确中止，稳定读取见 7，当前仍在窗口内 | 原账本不变。B 重算、从 7 认领至 8，终结成功并复核才调用一次，受理回写至 9。若已过期则零调用 |
| 正常冷启，无在先写阻塞，适配层完成稳定读取见合法 7 | 直接按 7 运行同一流程。无需推断上代是否正常退出，也不要求找到某条旧请求 |
| 持续无法取得终结证据 | 每次冷启或人工复核仍只读。内存队列为空、单次读旧值、固定等待、旧 Worker 消失均不解除隔离。安全适配方案未验收前不写不发 |

以下数据修复、清除和升级仅在排除未决覆盖后进行，不能用于解除 WRITE_UNKNOWN。

- 仅可信首次安装或用户确认彻底清除后初始化。结构损坏、引用悬空、账本不可信、异常回拨或非首次丢库，保留原件、停止外发并提示恢复，不把错误读成未设置。恢复配置要用新提交合并可信最新账本，不能拿旧备份覆盖新记录。无法证明账本完整时，隔离旧库，用户确认恢复后换 datasetId，所有分钟与开启起点重置到恢复时刻，仅覆盖未来，提示可能漏发。未决旧会话失效。删除本地数据后无法保证还原。
- 升级先备份，先兼容读再转换并校验完整副本，单次切换，失败保留原版。旧程序不能写新结构，降级须能保留最新账本和版本，否则只读。首版不自动清除防重键，容量不足拒写并提示，后续压缩另审。

## Shift · 班次版本

| 字段 | 类型 | 必填与缺省 | 约束与含义 |
|---|---|---|---|
| id | string | 必填，新建生成 | 非空，稳定不复用，内置 day、late、rest 与 kind 同名，自定义唯一且避开保留值 |
| version | integer | 必填，1 | 同 id 每次变更加 1，(id, version) 唯一 |
| effectiveAt | Instant | 必填，提交时刻 | 同 id 不得递减，同毫秒以 version 决胜，历史按当日结束前最后版本解析 |
| kind | enum | 必填，custom | day / late / rest / custom，不随名称改变 |
| name | string | 必填，传入 | 去首尾空白后 1～12 个 Unicode 码点，活动项中唯一 |
| label | string | 必填，默认名称首字 | 1～2 个可见字符，活动项中唯一，冲突要求重选 |
| color | string | 必填，默认 slate | 预设 slate、blue、orange、green、purple，须有文字 |
| order | integer | 必填，自动分配 | 正整数，内置依次 1～3，自定义按当前最大值加 1，同 id 固定，不同 id 唯一 |
| times | ReminderTime[] | 必填，空数组 | 依 R2 预置，按 at 排序，rest 只能为空 |
| archived | boolean | 必填，false | 归档后退出循环，旧版本仍可解析 |

初始化用 [R2](../product/PRD.md) 名称、标识与时间，颜色依次 blue、orange、slate。新建生成版本 1，保存变化追加不可变版本，同 id 的 kind 不变。内置不可删除或归档。自定义有今天或未来引用时阻止删除，仅历史引用时追加 archived=true 版本并保留旧版，无任何引用才可移除。归档不复活。唯一性以每个 id 的最新未归档版本比较，归档项不占名称与标识。

示例 `{"id":"day","version":1,"effectiveAt":1797552000000,"kind":"day","name":"白班","label":"白","color":"blue","order":1,"times":[{"at":"09:30"},{"at":"18:30"}],"archived":false}`。

## ReminderTime · 班次内值对象

| 字段 | 类型 | 必填与缺省 | 约束与含义 |
|---|---|---|---|
| at | TimeKey | 必填，传入 | 班次版本内唯一，编辑按移除旧值再加新值原子提交，不带跨日偏移 |

示例 `{"at":"18:30"}`。没有独立 ID 或发送状态。

## Schedule · 日期排班

| 字段 | 类型 | 必填与缺省 | 约束与含义 |
|---|---|---|---|
| date | DateKey | 必填，传入 | 数据集内唯一，未设置时移除整条记录 |
| shiftId | string | 必填，传入 | 引用 Shift.id，新增时必须活动，历史按 R2 解析 |
| updatedAt | Instant | 必填，提交时刻 | 最近一次改排时刻，不能单独用于推断所有提醒的生效时刻 |
| minutes | ActiveMinute[] | 必填，按解析版本生成 | 每项仅含必填 at: TimeKey 和 eligibleFrom: Instant。at 升序唯一，集合必须等于该日班次的 times，空集合为 [] |

示例 `{"date":"2026-12-19","shiftId":"day","updatedAt":1797552000000,"minutes":[{"at":"09:30","eligibleFrom":1797552000000},{"at":"18:30","eligibleFrom":1797552000000}]}`。

- 日期无记录为未设置。有记录时，今天及未来取最新活动版本。过去取 effectiveAt 严格早于该日次日北京 00:00 的最后版本，同毫秒取最高 version。过去拒绝改排，午夜无需批量封存。例：18 日引用 day v1，19 日 00:00 新增 v2，18 日仍显示 v1，19 日及以后用 v2。缺版本、解析到归档或分钟不符均按损坏处理。
- 每次提交按**日期与分钟**比较前后集合，对所有受影响的非过去日期同批更新 minutes。交集保留原起点（含换班同分钟及原来已不合格的点），新增用 commitAt，移除即丢弃起点。分两次删除再加取第二次提交时刻。updatedAt 只在日期指派变化时更新。休息与普通零时间班次均有记录和空 minutes，靠 shiftId 解析类别。
- 例如 18 日 07:00 排白班，18:30:01 直接改到含 18:30、18:35 的组合班，分别得到起点 1797548400000、1797589801000。若先清空再于同一时刻重排，两个起点均为 1797589801000，18:30 已无资格。记录键独立保留。

## Settings · 每数据集唯一

| 字段 | 类型 | 必填与缺省 | 约束与含义 |
|---|---|---|---|
| zone | string | 必填，Asia/Shanghai | 只读常量 |
| checkinEnabled | boolean | 必填，true | 打卡计划开关，不能代表系统权限 |
| checkinMode | enum | 必填，system | Edge 本地 system / popup，新装默认 system，非法输入拒绝 |
| popupSound | boolean | 必填，true | 仅控制弹窗提示音，播放受限不影响视觉展示 |
| missingEnabled | boolean | 必填，true | 缺失检查开关 |
| missingAt | TimeKey | 必填，20:00 | MVP 固定，只读 |
| checkinFrom | Instant 或 null | 必填，初始化时刻 | 打卡本轮连续开启起点，关闭时且仅此时为 null |
| missingFrom | Instant 或 null | 必填，初始化时刻 | 缺失本轮连续开启起点，关闭时且仅此时为 null |

示例 `{"zone":"Asia/Shanghai","checkinEnabled":true,"checkinMode":"system","popupSound":true,"missingEnabled":true,"missingAt":"20:00","checkinFrom":1797548400000,"missingFrom":1797548400000}`。

关闭只清该类开启起点，重新开启取 commitAt。连续开启不重置，切模式或声音不改起点。打卡实际起点取分钟起点与 checkinFrom 的较晚者。首版 Edge 不持久化旧草案中恒假的 cloudEnabled。

<a id="plan"></a>
## Plan · T-09 输出与 T-10 输入

只读派生，随版本或北京日变化重建，不另存候选队列。以下字段全部必填，无隐含缺省。datasetId、revision、settings 来自同一快照，today 为注入时钟的 DateKey，days 为**全部今天及未来已排日期**按日期升序投影，每项只含 date 与 minutes，类型、唯一性与 Schedule 相同。缺席才表示未设置，不能省去空 minutes 的日期。仅在完整快照验证通过后生成。

虚构 LocalSnapshot，07:00 初始化并排晚班、次日休息，后续编辑至 revision 7。

```json
{
  "schemaVersion":1,"datasetId":"demo","revision":7,
  "shifts":[
    {"id":"day","version":1,"effectiveAt":1797548400000,"kind":"day","name":"白班","label":"白","color":"blue","order":1,"times":[{"at":"09:30"},{"at":"18:30"}],"archived":false},
    {"id":"late","version":1,"effectiveAt":1797548400000,"kind":"late","name":"晚班","label":"晚","color":"orange","order":2,"times":[{"at":"08:00"},{"at":"17:00"},{"at":"19:00"},{"at":"23:00"}],"archived":false},
    {"id":"rest","version":1,"effectiveAt":1797548400000,"kind":"rest","name":"休息","label":"休","color":"slate","order":3,"times":[],"archived":false}
  ],
  "schedules":[
    {"date":"2026-12-18","shiftId":"late","updatedAt":1797548400000,"minutes":[{"at":"08:00","eligibleFrom":1797548400000},{"at":"17:00","eligibleFrom":1797548400000},{"at":"19:00","eligibleFrom":1797548400000},{"at":"23:00","eligibleFrom":1797548400000}]},
    {"date":"2026-12-19","shiftId":"rest","updatedAt":1797548400000,"minutes":[]}
  ],
  "settings":{"zone":"Asia/Shanghai","checkinEnabled":true,"checkinMode":"system","popupSound":true,"missingEnabled":true,"missingAt":"20:00","checkinFrom":1797548400000,"missingFrom":1797548400000},
  "records":[]
}
```

08:00 的预期 Plan。配合空键列表和 now=1797552000000 得到[计算样例](NOTIFICATION.md#compute)。

```json
{
  "datasetId":"demo","revision":7,"today":"2026-12-18",
  "settings":{"zone":"Asia/Shanghai","checkinEnabled":true,"checkinMode":"system","popupSound":true,"missingEnabled":true,"missingAt":"20:00","checkinFrom":1797548400000,"missingFrom":1797548400000},
  "days":[
    {"date":"2026-12-18","minutes":[{"at":"08:00","eligibleFrom":1797548400000},{"at":"17:00","eligibleFrom":1797548400000},{"at":"19:00","eligibleFrom":1797548400000},{"at":"23:00","eligibleFrom":1797548400000}]},
    {"date":"2026-12-19","minutes":[]}
  ]
}
```

## Candidate 与 NotificationRecord · 候选和执行记录

EventKey 为数据集内唯一字符串，打卡用 `checkin/YYYY-MM-DD/HH:mm`，缺失用 `missing/YYYY-MM-DD`。日期分别为北京打卡日和检查日。作用域由本地配置文件和 datasetId 隔离，键中不加班次、版本、渠道或目标。以下公共字段同时用于两者，记录由候选复制，不能反向通过当前班次重建历史记录。

| 字段 | 类型 | 必填与缺省 | 约束与含义 |
|---|---|---|---|
| key、kind、day | EventKey、枚举、DateKey | 均必填，计算 | kind 为 checkin 或 missing，与键及业务日一致 |
| minute | TimeKey | 仅打卡必填 | 键中的原计划分钟 |
| dueAt | Instant | 必填，计算 | day 与 minute 或固定检查时间合成 |
| revision | integer | 必填，取输入版本 | 候选的计算基准，落账时为首次插入前的权威版本，之后不变 |
| targetDate、missingCount | DateKey、integer | 仅缺失使用 | 缺失必填数量 0～5，大于零时必填最早缺口，否则省略目标。调用前复核可更新汇总。打卡用 day 定位 |

Candidate 仅在一次计算中有效，示例见[到期集](NOTIFICATION.md#compute)。NotificationRecord 另含以下字段，同键只能插入一次，所有状态均占键。状态迁移见[调度](NOTIFICATION.md#execute)。

| 字段 | 类型 | 必填与缺省 | 约束与含义 |
|---|---|---|---|
| state | 枚举 | 必填，按判定 | claimed、accepted、failed、unknown、skipped、expired |
| updatedAt | Instant | 必填，写入时刻 | 最后状态或关联回执更新 |
| channel | system 或 popup | 认领时必填 | 记录唯一选定渠道，缺失只能 system。未认领则省略 |
| calledAt | Instant | 写回已知调用结果时必填 | 最终复核与调用共用的时刻，崩溃丢失时不可据缺项断言未调用 |
| reason | string | 异常或跳过必填 | 脱敏原因码，禁止原始响应 |
| popup | object | 仅弹窗成功绑定后必填 | 按键保存下表字段，同窗各键共用会话与窗口号 |

| popup 内字段 | 类型 | 必填与缺省 | 约束与含义 |
|---|---|---|---|
| sessionId、windowId | 非空 string、integer | 均必填，创建时绑定 | 会话本地唯一且不复用，窗口号由平台给出，须核验来源 |
| action | created 或 merged | 必填，实际结果 | 新窗或向已核验会话追加此键 |
| renderedAt | Instant | 有渲染回执才写 | Worker 收到有效页面渲染报告的时刻，不表示目视 |
| sound | 枚举 | 必填，按偏好 off 或 waiting | 许可已占用 attempted，结果 played 或 blocked，缺回执不能回退状态 |
| dismissal | 枚举 | 必填，open | confirmed 为用户确认，native 为原生关闭，unverified 为结束原因或渲染未核实。结束不表示打卡 |

<a id="states"></a>
### QA-05 · NotificationRecord 合法组合

下表继承公共字段及 updatedAt、state。记录 revision 必须小于所在快照 revision。除 NO_GAP、FILLED 外，missing 记录均为数量 1～5 且带窗口内最早目标，只能选 system。checkin 禁止缺失汇总字段。表中“禁止”要求省略字段，不能用 null 占位。所有状态都占键。

| 状态 | 额外必填 | 禁止 | 允许的后续变化 |
|---|---|---|---|
| claimed | channel | calledAt、popup、reason | 本轮可更新缺口、转 accepted、failed、unknown、认领后 skipped 或 expired。失去持有者后按未知展示，只有可信原调用回执可再细化 |
| accepted / system | channel=system、calledAt | popup、reason | 终态 |
| accepted / popup | channel=popup、calledAt、完整 popup 绑定 | reason | 仅更新同绑定的渲染、声音及结束字段 |
| failed / 调用前 | channel、reason 为 NO_GRANT、PERMISSION_UNKNOWN（仅 system）或 WINDOW_INVALID（仅 popup） | calledAt、popup | 终态 |
| failed / 调用后 | channel、calledAt、reason=REJECTED | popup | 终态 |
| unknown | channel、reason=RESULT_UNKNOWN。已知发起时必须有 calledAt，失去执行上下文无法确认时省略 | popup | 仅可信原结果可补全为 accepted 或调用后 failed，不能重新请求 |
| skipped / NO_GAP | 直接插入，kind=missing、reason=NO_GAP、missingCount=0 | channel、calledAt、popup、targetDate | 终态，当日不再查 |
| skipped / FILLED | 从 claimed 转入，kind=missing、channel=system、reason=FILLED、missingCount=0 | calledAt、popup、targetDate | 终态 |
| skipped / 其他 | channel、reason 为 DISABLED、REMOVED（仅打卡）或 NOT_EFFECTIVE | calledAt、popup | 终态 |
| expired | channel、reason 为 TOO_LATE（仅打卡）或 DAY_ENDED | calledAt、popup | 终态，仅用于已认领后越界 |

- 新记录只允许 claimed 或 NO_GAP。calledAt 必须符合原键调用窗口，首次记录后不可改。popup 仅用于打卡，同一 sessionId 固定一个 windowId。waiting 不能带 renderedAt，attempted、played、blocked 必有 renderedAt，off 可在渲染前后保留。native 要有渲染证据，confirmed 以显式确认成功为准。结束状态不回退。
- 同一事实重复回执无变化，不增版、不再发许可。冲突回执或非法请求拒绝，保留合法记录。若**已存** accepted/popup 缺绑定、NO_GAP 数量为 2 或其他组合非法，返回 CORRUPT 并隔离快照，禁止删记录、降级为未处理或重发。

以下为两条独立的合法记录，分别为系统受理与同一点在另一配置的弹窗合并。两个示例不可放入同一账本。

```json
{"key":"checkin/2026-12-18/08:00","kind":"checkin","day":"2026-12-18","minute":"08:00","dueAt":1797552000000,"revision":7,"channel":"system","state":"accepted","calledAt":1797552000087,"updatedAt":1797552001200}
```

```json
{"key":"checkin/2026-12-18/08:00","kind":"checkin","day":"2026-12-18","minute":"08:00","dueAt":1797552000000,"revision":12,"channel":"popup","state":"accepted","calledAt":1797552000020,"updatedAt":1797552000180,"popup":{"sessionId":"s1","windowId":42,"action":"merged","renderedAt":1797552000170,"sound":"attempted","dismissal":"open"}}
```

TC-28、42 反例。将上条记录的 popup 整项移除，其他字段保持，或读取下面这条无缺口记录，两者均须隔离，已占键保留。下例数量改为 0 并同时移除 targetDate 才是合法的 NO_GAP。

```json
{"key":"missing/2027-01-10","kind":"missing","day":"2027-01-10","dueAt":1799582400000,"revision":7,"state":"skipped","reason":"NO_GAP","missingCount":2,"targetDate":"2027-01-12","updatedAt":1799582400010}
```

<a id="transfer"></a>
## 手动文件 · FR-007、R7（P1 实现）

UTF-8 JSON，白名单递归封闭，下表每项必填，无默认补值。按导出时北京日截取今天及未来的有效排班，未设置不占行，仅带被引用的最新活动定义。文件为一次性副本，明文由用户保管。静态 ICS 不参与还原。

| 位置 | 唯一允许的字段与类型 | 约束 |
|---|---|---|
| 根对象 | format: string、formatVersion: integer、zone: string、shifts: array、schedules: array | 固定 checkin-reminder、1、Asia/Shanghai。两数组可同时为空 |
| shifts 每项 | id、kind、name、label、color 均为 string，times: ReminderTime[] | 依 Shift 校验身份、文本、颜色和分钟。按原班次顺序输出。内置 ID 固定，自定义导出时按文件内顺序改编为 c1、c2 等，ID 唯一。文件内名称和标识各自唯一 |
| times 每项 | at: TimeKey | 升序、唯一。休息必须空，普通允许空 |
| schedules 每项 | date: DateKey、shiftId: string | 日期唯一，导出升序，引用本文件唯一 id，所有定义必须被引用 |

禁止附带身份、权限、设置、版本历史、本地代号、起点、记录、候选、窗口或播放状态。采用**从零挑选字段**导出。先验整个文件再算冲突，拒绝无效编码、语法、同一对象重复属性（解析覆盖前识别）、未知或缺失字段、非法类型、非法日期、重复日期或定义、无效引用和越界值。过去行也须通过校验。未知格式、时区或版本整批拒绝，不猜测降级。将来先审新版本与转换样例，保留 v1 读取，经显式转换再校验，不原地改源文件。

### 预览与确认

1. 文件 ID 只连接文件内部。内置按 kind 找本地项，比较 (kind, name, label, color, times) 全部规范值，相异为冲突。自定义按同一元组复用活动项，同名或同标识但定义不同均冲突，其余按文件顺序新建本地 ID 和 order。归档项不复活。
2. 每日按顺序取首个适用结论，过去为 PAST，已有休息为 REST，其他已排为 OCCUPIED，定义冲突为 SHIFT_CONFLICT，其余可写。未列日不动。预览为本次文件内容绑定的临时值，必含 datasetId、revision、today、可写日期数组 writeDates 和跳过数组 skipped（每项 date、reason），按日升序。新定义可从 writeDates 与原文件关联得到，仅为最终可写行准备，不提前落库。
3. Edge Worker 在核心预览外另发临时非空字符串 previewId，将文件原文、预览和发起页面关联。确认消息的 baseRevision 取预览 revision。previewId 不进入下方核心样例、文件或快照，Worker 回收丢失关联时重新预览。确认必须使用同一份已预览内容，换文件、换数据集、版本变化、北京跨日或预览丢失均要求重新预览。Worker 在队列内重验并复算差异，不信任页面传来的可写清单。以实际 commitAt 按 T-09 创建所需班次和排班，保留本地设置与完整账本，按[单次提交规则](#snapshot)全成或全不成。取消或空差异零写入。成功后调用 T-10，文件无法携带发送资格。

### TC-34～36 · 虚构金样与纸面预期

TC-34 正例。源端 2028-02-28 导出，03-01 未设置。任一方向导入到默认空排班库，目标端 datasetId 为 target，北京 02-28 07:00、revision 4，假定新 ID 依次分配为 local4、local5。

```json
{
  "format":"checkin-reminder","formatVersion":1,"zone":"Asia/Shanghai",
  "shifts":[
    {"id":"rest","kind":"rest","name":"休息","label":"休","color":"slate","times":[]},
    {"id":"c1","kind":"custom","name":"短班","label":"短","color":"green","times":[{"at":"09:30"}]},
    {"id":"c2","kind":"custom","name":"培训","label":"训","color":"purple","times":[]}
  ],
  "schedules":[
    {"date":"2028-02-28","shiftId":"c1"},
    {"date":"2028-02-29","shiftId":"rest"},
    {"date":"2028-03-02","shiftId":"c2"}
  ]
}
```

一次写入这 3 个日期后 revision 5，引用依次 local4、rest、local5，03-01 仍缺。提交当刻无到期，下一点 `checkin/2028-02-28/09:30`，起点 1835305200000，到期 1835314200000。当天再导出得到相同定义和日期。09:30 整才确认则该新增点不追发，下一点为 20:00 检查。

TC-35 反例。以下文件**语法有效**，但根多出 records，整批拒绝。另从正例每次只改一处，依次把版本改为 2、闰日改为 2027-02-29、复制 c1 的时间项、首行引用改为 ghost、增加 ownerId 或在时间项增加 eligibleFrom，均无预览写入，revision 仍为 4。

```json
{"format":"checkin-reminder","formatVersion":1,"zone":"Asia/Shanghai","shifts":[],"schedules":[],"records":[]}
```

TC-36 独立分支。正例刚提交后立即重导的预览如下，无新班次、无增版，下一点与记录不变。

```json
{"datasetId":"target","revision":5,"today":"2028-02-28","writeDates":[],"skipped":[{"date":"2028-02-28","reason":"OCCUPIED"},{"date":"2028-02-29","reason":"REST"},{"date":"2028-03-02","reason":"OCCUPIED"}]}
```

- 另从 revision 4 开始，本地 02-29 已休息、03-01 已排白班，已有“短班”仅 10:00。预览 02-28 为 SHIFT_CONFLICT、02-29 为 REST，仅写 03-02 并新建“培训”，03-01 不变。取消或明确写失败仍为 4，无孤立班次。
- 空排班库预览后他页改排使 4 → 5，旧确认返回 CONFLICT，不覆盖版本 5。若版本未变但到 02-29，重新预览将 02-28 列 PAST，不为它创建“短班”。迟到的旧发送回执仍按本地键处理，绝不从文件重建或覆盖账本。

## 微信持久化（历史备选，冻结）

- 历史方案由云端按目标日保存已设置标记及有效分钟集合。零时间仍留日期。云端以服务端提交时间比较新旧投影，拒绝回填伪造起点。此项不进入 Edge 快照或手动文件。
- 微信云按服务端用户键唯一保存绑定代号、已确认版本、两类开关、今天及未来的日期和时间、每用途订阅状态（unknown、可尝试、需补订、不可用）、最近一次用户主动启用或续期时间、到期索引 nextDueAt（Instant，可空）。未排班日期不传；完整替换要有版本、完整性校验和提交回执，相同请求重放返回原回执。保存所有已配未来日期，容量超限拒绝整次提交并警示，不能静默截断。云端按下一检查或打卡点取最小值，禁止逐分钟全表扫描。
- 原始 OpenID 仅服务端发送所需的受限映射可读。云端过去排班日终后清除，脱敏执行记录暂留 7 天，清理不得重新开放历史发送窗口。建议云提醒 90 天无主动续期到期停用并清除计划，启用前告知日期、到期前在应用内提示，为已冻结的历史建议，Q-03 不授权启用。主动删除清除个人数据及绑定，拒绝旧绑定的迟到请求，不能自动重建。再次主动启用须生成新绑定，以服务端新提交时刻为全部候选和检查的生效起点。已到期的分钟和当日已过的检查均不会重放，无需保留已删除账号的防重信息。设备时间明显回拨时暂停并校时。
