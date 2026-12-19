# 数据字典与一致性

对应 [FR-001～005、FR-007、NFR-001～003](../product/PRD.md)。下表每行按“字段、类型、必填与缺省、约束与含义”解释。必填无默认值用“必填，传入”表示。示例全为虚构片段，不含真实凭据。

## 公共约定

- DateKey 为补零的 YYYY-MM-DD 字符串，校验真实公历日并往返比对。TimeKey 为 HH:mm，00:00～23:59。Instant 为安全整数 UTC Unix 毫秒。用北京日历分量和固定偏移转换，不用设备本地构造器解释裸日期。2026-12-18 08:00 北京时间等于 2026-12-18T00:00:00Z。
- 每个本地数据集独立命名空间。快照包含 schemaVersion（必填整数，初始 1）、revision（必填非负整数，初始 0，每次有效编辑加一）、班次版本集合、按日期索引的排班、唯一设置、发送记录及必要的待提交状态。首次空集合，初始化后有内置班次。未知版本只读，迁移先备份、校验后切换。并发写以基准版本比较，禁止时间戳覆盖。
- 下列逻辑模型不强制一模型一张表。Edge 单写者维护一致快照；小程序本地可用双槽写入后切换活动指针，保留上次有效版本。恢复旧配置不能回退防重记录，无法证明记录完整则隔离并以恢复时刻为起点，仅处理未来事件。

## Shift · 班次版本

| 字段 | 类型 | 必填与缺省 | 约束与含义 |
|---|---|---|---|
| id | string | 必填，新建生成 | 稳定不复用，内置 day、late、rest，自定义唯一 |
| version | integer | 必填，1 | 同 id 单调递增，(id, version) 唯一 |
| effectiveAt | Instant | 必填，提交时刻 | 同毫秒以 version 决胜，历史按当日结束前最后版本解析 |
| kind | enum | 必填，custom | day / late / rest / custom，不随名称改变 |
| name | string | 必填，传入 | 去首尾空白后 1～12 个 Unicode 码点，活动项中唯一 |
| label | string | 必填，默认名称首字 | 1～2 个可见字符，活动项中唯一，冲突要求重选 |
| color | string | 必填，默认 slate | 预设 slate、blue、orange、green、purple，须有文字 |
| order | integer | 必填，自动分配 | 正整数，内置 1～3，自定义递增，活动项唯一 |
| times | ReminderTime[] | 必填，空数组 | 依 R2 预置，按 at 排序，rest 只能为空 |
| archived | boolean | 必填，false | 归档后退出循环，旧版本仍可解析 |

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

示例 `{"date":"2026-12-19","shiftId":"day","updatedAt":1797552000000}`。无引用不自动填休息。版本压缩仅可删除不会再被历史日期或当前配置引用的旧版本。发现悬空引用阻止受影响的提醒、缺失判定及云覆盖。

## Settings · 每数据集唯一

| 字段 | 类型 | 必填与缺省 | 约束与含义 |
|---|---|---|---|
| zone | string | 必填，Asia/Shanghai | 只读常量 |
| checkinEnabled | boolean | 必填，true | 打卡计划开关，不能代表系统权限 |
| checkinMode | enum | 必填，system | Edge 本地 system / popup，旧数据或非法值回退 system |
| popupSound | boolean | 必填，true | 仅控制弹窗提示音，播放受限不影响视觉展示 |
| missingEnabled | boolean | 必填，true | 缺失检查开关 |
| missingAt | TimeKey | 必填，20:00 | MVP 固定，只读 |
| cloudEnabled | boolean | 必填，false | 微信用户意愿，Edge 恒 false，实际生效看云回执 |

示例 `{"zone":"Asia/Shanghai","checkinEnabled":true,"checkinMode":"system","popupSound":true,"missingEnabled":true,"missingAt":"20:00","cloudEnabled":false}`。

## NotificationRecord · 执行与防重

| 字段 | 类型 | 必填与缺省 | 约束与含义 |
|---|---|---|---|
| scope | string | 必填，由存储层提供 | Edge 配置文件内隐式 local，微信由服务端映射用户，不含明文凭据 |
| kind | enum | 必填，传入 | checkin 或 missing |
| day | DateKey | 必填，传入 | 打卡日或检查日，不是缺失目标日 |
| minute | TimeKey | 打卡必填，缺失省略 | 计划分钟 |
| dueAt | Instant | 必填，计算 | 北京 day 加计划时间转换，禁止存客户端本地偏移 |
| revision | integer | 必填，传入 | 认领时权威计划版本，仅审计，不参与唯一键 |
| state | enum | 必填，认领为 claimed | claimed、accepted、unknown、failed、skipped、expired，语义见[通知协议](NOTIFICATION.md) |
| updatedAt | Instant | 必填，当前时刻 | 最后转换时间 |
| reason | string | 可选，省略 | 脱敏原因码，如 NO_GRANT，禁止原始响应 |
| targetDate | DateKey | 可选，省略 | 有跳转目标时保存，缺失取最早缺口 |

示例 `{"scope":"local","kind":"checkin","day":"2026-12-18","minute":"08:00","dueAt":1797552000000,"revision":7,"state":"accepted","updatedAt":1797552001200}`。

唯一键为 (scope, checkin, day, minute) 或 (scope, missing, day)。与班次、模板、版本、缺失列表无关。按键插入，已存在即禁止再次获得发送权。

## 手动文件契约 · FR-007

文件和本地数据库独立版本管理。建议使用 UTF-8 JSON，顶层仅含 format（固定 checkin-reminder）、formatVersion（整数 1）、zone（Asia/Shanghai）、shifts 和 schedules（数组）。五项必填。shifts 为去掉版本历史的活动定义，只含 id、kind、name、label、color、times，按原顺序列出被引用的项。schedules 只含 date 与 shiftId。未设置不生成记录，休息保留显式引用。最小金样如下。

```json
{"format":"checkin-reminder","formatVersion":1,"zone":"Asia/Shanghai","shifts":[{"id":"rest","kind":"rest","name":"休息","label":"休","color":"slate","times":[]}],"schedules":[{"date":"2028-02-29","shiftId":"rest"}]}
```

- 序列化使用白名单，不导出 Settings、NotificationRecord、时间起点、用户信息或内部版本。未知格式、未知字段、非法日期、重复键、重复时间、悬空引用和不匹配的内置身份均拒绝整个文件，不执行任何文件内容。
- 文件 ID 只在该文件内作引用。内置班次按 kind 匹配，自定义按完整定义复用，新增时生成本地 ID 和顺序。已有内置定义不同或同名、同标识但定义不同的项列为冲突，跳过关联日期，不改本地班次。仅新建最终写入日期所需的班次。
- 执行[规则 R7](../product/PRD.md)。预览含本地 revision、可写日期和跳过原因。确认时重新核对当前北京日及版本，变更则重新预览。无差异不增加版本，保留本机发送账本。静态 ICS 仅作手机实验，不能作为 JSON 导入。

## 派生计划与微信持久化（仅首条的本地规则适用本版）

- 本地从排班派生、云端按目标日保存已设置标记及有效分钟集合。零时间仍留日期。新增候选记录 eligibleFrom（必填 Instant，当前权威提交时刻），未变的键沿用原值，删除即失效。检查开关也保留本次连续启用起点。仅当 eligibleFrom 早于 dueAt 才可执行。云端以服务端提交时间比较新旧投影，拒绝回填伪造起点。
- 微信云按服务端用户键唯一保存绑定代号、已确认版本、两类开关、今天及未来的日期和时间、每用途订阅状态（unknown、可尝试、需补订、不可用）、最近一次用户主动启用或续期时间、到期索引 nextDueAt（Instant，可空）。未排班日期不传；完整替换要有版本、完整性校验和提交回执，相同请求重放返回原回执。保存所有已配未来日期，容量超限拒绝整次提交并警示，不能静默截断。云端按下一检查或打卡点取最小值，禁止逐分钟全表扫描。
- 原始 OpenID 仅服务端发送所需的受限映射可读。云端过去排班日终后清除，脱敏执行记录暂留 7 天，清理不得重新开放历史发送窗口。建议云提醒 90 天无主动续期到期停用并清除计划，启用前告知日期、到期前在应用内提示，为已冻结的历史建议，Q-03 不授权启用。主动删除清除个人数据及绑定，拒绝旧绑定的迟到请求，不能自动重建。再次主动启用须生成新绑定，以服务端新提交时刻为全部候选和检查的生效起点。已到期的分钟和当日已过的检查均不会重放，无需保留已删除账号的防重信息。设备时间明显回拨时暂停并校时。
