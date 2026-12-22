# T-11 · Edge 本地存储交接

状态见[台账](../../../docs/management/TASKS.md)。[ADR-29～31](../../../docs/management/DECISIONS.md#mac-g1) 仅覆盖 macOS 开发。FR-001～005、NFR-002、003。实现[存储最低保证](../../../docs/architecture/ARCHITECTURE.md#storage)与[快照模型](../../../docs/architecture/DATA_MODEL.md#snapshot)。没有引入运行依赖、网络、权限或账户。正式入口、旧实验数据和离线月历未接入。

## T-17 消费约定

后台每代只持有一个 `LocalStore`。只在可信 Worker 中构造同步变更函数，绝不转发页面提供的快照、函数或补丁。页面只发[意图](../../../docs/architecture/NOTIFICATION.md#messages)。

1. `await store.read()` 在同仓读写事务中取得稳定快照。仅 `READY` 可交给计算端。`UNINITIALIZED` 表示库不存在，不能据此断言首次安装。只有可信安装事件或用户明确确认清空之后才可 `initialize(新生成的 datasetId)`。新库和首份快照在同一建库事务内创建，已存在的库不覆盖。日常读取丢库须暂停并提示无法自动找回，不能填默认值。
2. `commit({datasetId, revision}, derive)` 在队列里按最新快照再次核对版本。回调拿到分离副本和试算时刻，调用核心后只返回变动字段或明确错误。排班取 shifts、schedules，不传 changes。账本按完整数组提交，禁止释放键。省略 recoveryAt 表示保留，null 表示明确解除。空变更返回 UNCHANGED。不得在事务内等待或调用外部 API。
3. 校验后紧邻 put 再取时钟。新增生效起点等本次试算字段更新至最终时间，保留原分钟起点与实际 calledAt。试算跨分钟时本轮不写，返回 CONFLICT。重新读数后按最新日期和请求资格处理，不能用旧版本覆盖或自动重复执行用户操作。单键回执比对账本首次 revision，多键确认按身份及完整集合核对，不能把消息版本直接当作存储基准。T-17 仍负责可信来源、状态机、权限、调度与发送。
4. 仅建库成功或事务 complete 返回 COMMITTED。WRITE_FAILED 表示明确未提交。WRITE_UNKNOWN 包括超时和不可确认的读写结果，禁止外发或重试写入，只有主动 read 取得 READY 才能解除当前隔离。旧 claimed 保持占键，不能重获调用资格。CORRUPT、UNSUPPORTED_VERSION、CLOCK_ERROR 均需停止处理并提示检查。不提供清账、旧库回写或自动换库的旁路。

## 2026-12-21 第一次定向返修 · 待独立复验

按[首轮裁决](../../../docs/management/reviews/T11_R1.md)复现。修前在独立 Edge 配置中，建库前的分钟起点和缺失开关起点均能从 NOT_EFFECTIVE 变为到期并落账 claimed。已有分钟与打卡重开回填到 07:59 均可提交。实验止于本地认领，无外发。下表为返修后的校验和专项断言。

| 缺陷与用例 | 读写边界与对照 |
|---|---|
| DEF-1101 · TC-10、15、28 | day、late、rest 的 v1 必须有共同初始化时间。分钟及已开启开关的起点不得更早。读、初始化和提交遇到损坏都返回 CORRUPT，不交付快照，不执行变更回调，不改原件或占键。单份快照无法还原所有建库后的合法形式旧值 |
| DEF-1101 · TC-10、15 | 内部回调按日期和分钟保留交集，连续开启保留原值，关闭须为 null。新增与重开须填回调试算时间，存储映射到最终 commitAt。非法改动返回 INVALID_STATE。直接换班后 08:00 仍从 07:00 生效，08:15 取 08:01:00.020。清空后重排两点均取 .021。20:00 整或之后重开不补当天 |
| DEF-1102 · TC-07、24 | 日期指派变化和新增或改变的账本事实须填试算 updatedAt。同毫秒试算下，换班与受理回写修前均停在 +0，修后分别取 +7、+9 ms。未变指派及记录保持原值，认领版本与 calledAt 不随提交取时移动 |
| DEF-1103 · TC-03、04、28 | 过去行与已有班次版本不可改写，拒绝首轮可提交的删除昨日行及改名旧版。可追加归档版本，可整组移除未引用自定义项。T-17 仍须只接受经过核心验证的意图 |

## 如何复验

从隔离副本根目录运行。使用 [49 个原始文件](../../../docs/management/reviews/LOCAL_INPUTS.sha256)加本目录的修后清单，含新增的 tests/origins.mjs。需具备 TypeScript 5.9.3。根测试构建 dist/core/reminders 供浏览器专项复核候选，存储独立编译到 dist/store。浏览器脚本依赖测试机已有的 Playwright 和 Edge，未给项目增加依赖。

```sh
npm ci --offline --ignore-scripts
npm run typecheck
npm test
node node_modules/typescript/bin/tsc -p apps/edge/store
node --test apps/edge/store/tests/snapshot.test.mjs
node apps/edge/store/tests/browser.mjs
```

如 Playwright 安装在仓库外，以 PLAYWRIGHT_PATH 环境变量指定已有模块 index.mjs 的绝对路径。浏览器脚本仅在系统临时目录创建独立、离线、无业务权限的 MV3 扩展及配置。仅在该测试副本用页面并发访问，在单独的 origins 配置内逐例重置虚构库、注入损坏并复读原件。关闭后不会写入个人 Edge 配置。禁止将测试页或诊断入口打入正式包。

## 验证边界与回退

- TC-07 存储顺序与明确失败，TC-24 旧写终结、并发、占键与失联，TC-28 损坏与旧版本隔离，TC-30 本地无上传。UI 回滚、撤销、真实发送、系统重启、实际磁盘耗尽、断电、升级迁移、Windows 和多年积累的完整账本压力均未验证。
- 每次写入克隆并校验完整快照，不清理历史。耗时会随数据量增长。普通事务请求 strict 持久性，不能证明强制断电后零丢失。外部用合法旧副本替换整库也可能无法识别。
- 本批未修改正式 manifest 或启动入口。回退仅撤返修差异，按首轮清单复核，维持正式入口断开，保留库供核查，不降级双写，不删除旧实验记录。

## 2026-12-20 作者自验

macOS 15.7.3，Node 24.24.0、npm 11.6.2、TypeScript 5.9.3、无头 Edge 159.0.4402.72。根环境无全局 npm，独立副本复用本机 npm 与离线缓存执行 npm ci --ignore-scripts、npm run typecheck、npm test。20 项类型、3 项产物、三时区各 43 项共 152 项次通过。另跑存储严格编译、4 组 Node 校验及浏览器脚本。运行输入由[本批清单](../../../docs/management/reviews/STORE_INPUTS.sha256)和上述原始清单共同确定。

| 检查 | 最终结果 |
|---|---|
| 冷启、提交时刻与竞争 | 冷读不自动建数据，重复初始化冲突。跨分钟拒写，重新试算保留最终写入前 1 ms 的生效起点。两个上下文同基准仅一方提交 |
| 受控交错 | A 保持写事务时 B 不先读到旧值，A 提交及中止后分别复核。阻塞超时后隔离，解除后重读。put 请求成功后中止事务返回明确失败 |
| 失联 | 注入完成事件丢失。后续写暂停，显式复核为版本 6，原认领版本 1 未变。未取得重新发送资格 |
| 中断 | 使用扩展重载中断持有未完成写事务的 Worker。新 Worker 读回完整版本 6、1,825 行排班、原 claimed，未见部分提交。这是人工制造的中断 |
| 连续修改与隔离 | 同队列依次提交白班、晚班、休息且保持账本。未来结构、损坏键和丢失快照均拒绝覆盖 |
| 重开与耗时 | 关闭再启动独立 Edge 配置保留排班、版本和占键。另测 1,825 天、单条账本、JSON 462,765 字节，末轮一次提交约 15.2 ms，读取约 12.1 ms。仅为样本，未推算容量上限 |

初次沙箱启动 Edge 遇到 SIGABRT，获准后在独立临时配置运行。一次尝试直接关闭调试目标未观察到 Worker 退出，未算通过。最终脚本改用临时扩展自身 reload 并等待新 Worker。测试未调用真实通知。以上为开发自测，独立 QA 尚未签收。
