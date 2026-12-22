# T-17 · 后台提醒与 T-24 交接

Edge-17 交 PM 集中验收，建议 IN_REVIEW。本轮 FR-002～005、NFR-001～003。[台账](../../../docs/management/TASKS.md)和[ADR-33 定向返修](../../../docs/agents/PROMPTS.md#worker-repair)限定写入本目录。未接入正式入口，Windows 暂缓，未发布。

## 接入步骤

1. T-24 获集成锁后，按本目录 tsconfig 的结构编译。以 dist/t17 为包内相对路径基准，保留 apps/edge/worker、apps/edge/store 和 packages/core 的运行 JS 依赖。另将 alert.html、alert.css、clock.png 放入同一 apps/edge/worker 目录。排除 tests、诊断和文档。只在一个模块 Worker 入口同步导入一次 index.js，或将下面的片段合入正式清单。不要同时启动两个控制器。
2. 扩展根保留 index.html，弹出面板和独立页共用。保留现有仅本地 CSP。以下是权限与入口提案，正式 manifest、entry、构建脚本和产物断言由 T-24 同步切换。

```json
{
  "background": { "service_worker": "apps/edge/worker/index.js", "type": "module" },
  "permissions": ["alarms", "notifications"]
}
```

IndexedDB 无需 storage 权限。用 runtime.onMessage 的平台发送者及 runtime.getContexts 关联本扩展顶层文档。创建、激活自有页及操作提醒窗不读其他站点内容。未申请 tabs、主机、脚本注入、后台常驻或网络权限。只在本地使用随机数据集、班次和窗口会话标识。不接入原型数据，不调用外部服务。

3. 以下按 [v1.0.0 冻结登记](../../../docs/management/reviews/T06_FREEZE.md)和[通知协议](../../../docs/architecture/NOTIFICATION.md#messages)适配。用 chrome.runtime.sendMessage 传 JSON。op 是本地只读查询或独立预览的路由，与公共 PageMessage 的 type 分开。工具栏固定为 index.html。独立标签页允许相同首页、原有仅日期地址和下表的分类地址。

**DEF-1701 来源校验。** 先校验平台给出的扩展 id、origin 和准确地址。标签页及提醒窗须匹配活动文档、顶层 frame、tab 和 window，业务弹窗另验真实 popup 窗口、数据集和会话。工具栏若有 documentId 则按文档校验。Edge 159 的工具栏及其子框架可能同时缺少 documentId、frameId、tab 和 documentLifecycle。仅在四者均缺且地址严格为首页时，收信即取全量上下文，进入写队列后再取一次。两次都必须唯一、同源、同址、顶层 POPUP、tabId 为 -1，且非空 contextId 和 documentId 分别一致。保留子框架参与歧义检查，拒绝多个面板、同址其他非标签页来源、旧面板排队后被替换、平台查验失败。页面不传身份或令牌。该分支依赖实测的平台元数据及活动上下文，不能直接从缺字段的消息取回发送文档 ID。

| 消费者 | 请求 | 结果与处理 |
|---|---|---|
| T-13、15、18 | `{op:"view"}` | READY 的 view 给出 datasetId、revision、asOf、北京 today、shifts、schedules、settings、processedKeys、nextCheckinAt、nextAt、recent、missed、warning。前两个时间分别供月历和后台。recent 为最后插入的至多 20 键的脱敏状态，遗留 claimed 按 unknown 展示。missed 为可能错过的提示，覆盖今日超时、昨天仍能推断的打卡缺口和近期过期记录 |
| T-13、15 | `{type:"editRoster",datasetId,baseRevision,intent}` | intent 为完整 EditIntent。createShift 的非空 id 只作页面临时值，Worker 分配最终 UUID，按返回的 view 更新引用。changes 仅为差异说明。历史和业务错误按核心原码处理，包括 IN_USE 的 referenceCount、nearestDate |
| T-18 | `{type:"editSettings",datasetId,baseRevision,patch}` | 非空 patch 只含 checkinEnabled、missingEnabled、checkinMode、popupSound 的子集。成功附 settings。禁止提交起点、快照、记录、平台内部事件或文件 |
| T-18 | `{op:"permission"}` | READY 的 permission 为 granted、denied 或 unknown，无授权弹窗。允许只表示 API 权限 |
| T-18 | `{op:"preview",mode:"popup",sound:false}` | mode 也可为 system，sound 必填布尔值。仅由用户主动点按。返回 accepted、failed、unknown、RESULT_UNKNOWN、NO_GRANT 或 BUSY。已有业务窗时拒绝另开预览。业务到期时让测试页自行关闭。系统测试 ID 独立，点击不定位。预览不认领、不改开关或闹钟 |
| T-13 | 通知点击打开或聚焦 `index.html?date=YYYY-MM-DD&kind=missing` 或 `&kind=checkin` | 从同数据集记录取 day 或原 targetDate 及 kind。固定参数顺序，按日期和类别一起复用。T-24 挂载后调用 CalendarController.locate(kind, date)，补齐后的原缺口仍按 missing 定位，由月历提示已有排班。旧 `?date=YYYY-MM-DD` 只定位，可传 checkin 作普通日期定位。非法日期、未知或重复参数拒绝访问，入口可回无参数首页。禁止调用切换班次 |
| 内部弹窗 | `{op:"list"}`、rendered、sound、confirm、verifyConfirm | 仅对应真实弹窗可读写。单键用记录首次 revision，多键用完整开放集合。关闭逐键结果见 receipts.ts 的 closeRows，来自同次提交后的快照。声音播放仅凭首次明确写成的 play=true |

**DEF-1702 时间与适配。** 读取、排班及设置写入的 APPLIED 和 UNCHANGED 均直接返回 view.asOf，单位为 UTC 毫秒，与 today、nextAt、nextCheckinAt 用同一投影取时。asOf 不表示提交时刻。T-24 将 readStable 解包为 view，月历和班次提交把 code 映射为 status，错误保留 code。完整历史供本地 resolve，班次只列最新活动版本。设置按端口解包权限和预览。没有修改 PageMessage、快照或文件格式。

编辑成功以 APPLIED 或 UNCHANGED 的 datasetId、revision、view 为准。按已确认版本顺序提交，丢弃迟到旧响应。mayStillReceive 为真时提示此前已发起或已认领的提醒可能仍收到。CONFLICT 重读，保留草稿，禁止盲重放。STALE 要求刷新绑定。WRITE_FAILED 沿用旧计划。WRITE_UNKNOWN 或传输失联时保留现场，只读提示“保存结果未明，编辑和提醒已暂停，可能错过提醒”，重新检查先取 view。稳定读仅恢复对当前状态的信任，不能当作原请求成功。只有可信 install 事件可建库。UNINITIALIZED、CORRUPT、UNSUPPORTED_VERSION、CLOCK_ERROR 停止操作，提示丢库或核查原件，禁止填空或清账。

ALARM_FAILED 显示“后台提醒待恢复”。NO_GRANT、PERMISSION_UNKNOWN 引导检查扩展、系统通知与专注模式。WINDOW_INVALID、REJECTED、RESULT_UNKNOWN 提供切回系统的入口，仅影响未来打卡。unknown 不重试。系统受理不保证横幅可见，played 不证明听到。设置页需说明 macOS 仅限清醒、保留目标配置至少一窗、通知允许且无专注抑制，关窗、退出或休眠可能迟到或错过。

## 调度及已知限制

- index.ts 和 edge.ts 顶层注册事件，queue.ts 串行稳定读取及条件提交。controller.ts 每轮按最新版本重算，调用核心区分打卡与检查。delivery.ts 在认领后异步查权限或窗口，调用前复核，仅豁免本轮自己的键。系统结果另入队，弹窗只等有界平台操作和绑定提交，不等渲染。创建仍未决时暂停新开窗。无第二渠道、无清账或自动重播。
- alarm.ts 仅使用 checkin-next。按正常 nextAt 先登记，回读核对，变更后追加一次有界复核。登记、窗口和平台结果等待上限 2.5 秒，页面请求 5 秒。没有常驻轮询。明确认领失败且正常点更晚时，先持久化 recoveryAt 才尝试一次 60 秒恢复，跨代不补建。清除标记要求无到期项且正常闹钟对账成功。恢复失败依靠下一入口。
- **T06-R2-02 按 ADR-33 保留受限。** 平台替身先挂起旧代 08:05，改排后新代登记 08:03。释放旧登记为成功、明确失败或复核期内丢响应，均核对到 08:03，回调一次，账本一键，下一点 09:00，无额外恢复。第四组在两代有限复核结束后才无回执覆盖，实际替身闹钟变成 08:05。08:03 的调用延迟 120 秒，按 R6 补一次。该用例断言的是反例，不能按可靠性通过计算。平台没有提供可用于此流程的按代比较替换，不能证明永不迟到覆盖。静默覆盖发生时可能没有实时提示。建议维持单闹钟、有限复核、每个正常入口修复与可观察失败提示。跨日或超窗仍禁止补发。另测推迟到 08:15，未认领、零调用、missed 为真。T-24 展示降级，T-27 复验。
- 浏览器页面仅在第一个绑定可核实时开始展示。重载通过持久回执和本页 sessionStorage 令牌避免重新许可。窗口关闭不代表完成打卡。预览占用、声音受限或辅助回执丢失不授权再发。

## 2026-12-22 定向返修自测

[修前、修后与专项日志](tests/R2-results.txt) · [修后 SHA-256 清单](WORKER_R2.sha256)，清单覆盖本模块除清单本身外的全部文件。macOS 15.7.3、无头 Edge 159.0.4402.72、Node 24.24.0、npm 11.6.2、TypeScript 5.9.3。

- PM 原始脚本每版两份独立临时配置。修前普通标签页 4/4 READY，面板 4/4 UNTRUSTED，只有面板消息缺发送文档 ID。修后标签页和真实 action.openPopup 面板各 4/4 READY。系统通知外发 0。初次沙箱内启动 SIGABRT，后在获准的临时离线配置执行。
- 新增双入口专项另用两份独立配置。各自由标签页提交白班、关闭声音至版本 2，面板与标签并存时读取，再改晚班、开启声音至版本 4。两入口关闭重开均读回版本 4，两份数据集独立。其他扩展页、面板及标签内子框架、伪造来源、预览和失效会话负例未产生越权写入。模拟点击同日两类通知各两次，只出现两个目标页，已签收月历对补齐的缺口显示已有排班，定位前后快照一致。
- 根类型检查、构建、Worker 严格编译和 Edge 联编通过。根回归 152/152、快照 6/6、Worker 三时区各 44/44，包含对两种静默覆盖后果的断言。PM 超窗脚本另行复跑。原浏览器专项覆盖 60 秒展示、重载、确认、原生关闭、65 次远期闹钟登记读回、6 个开关边界、12 组回执故障及两组受控交错，各 8 次负向读。业务时钟、通知、点击及音频为替身。未实测自然到期、系统横幅或听感。

## 隔离复验

按[首轮记录末节](../../../docs/management/reviews/EDGE_R1.md)从仓库根核对 ZIP 和清单。修前及修后分别用新临时目录，原包保留。npm 使用本机离线缓存，PLAYWRIGHT_PATH 指向已有 Playwright 的 index.mjs。

```sh
set -e
src="$PWD"
work=$(mktemp -d)
zip="$src/dist/verification/edge-r1-bcc4c2d-6b77117e.zip"
printf '%s  %s\n' a801c41c1e4abccfe0bd7a7fc35830f1685eec4f675989d4b8ef1caff643c5d6 "$zip" | shasum -a 256 -c -
unzip -q "$zip" -d "$work"
cd "$work"
shasum -a 256 -c "$src/docs/management/reviews/EDGE_R1_INPUTS.sha256"
cp "$src"/dist/verification/edge-pm-r1/{joint.json,popup-check.mjs} .
# 修前保留原模块，只运行离线安装、joint 联编及两轮 popup-check。
# 修后在单独的新临时副本内执行以下替换及全套检查。
mv apps/edge/worker "$work/worker-first-round"
cp -R "$src/apps/edge/worker" apps/edge/worker
shasum -a 256 -c apps/edge/worker/WORKER_R2.sha256
npm ci --offline --ignore-scripts
npm run typecheck
npm test
node node_modules/typescript/bin/tsc -p apps/edge/store
node --test apps/edge/store/tests/snapshot.test.mjs
node node_modules/typescript/bin/tsc -p apps/edge/worker
node_modules/.bin/tsc -p joint.json
node popup-check.mjs
node popup-check.mjs
node apps/edge/worker/tests/entries.mjs
for zone in Asia/Shanghai America/Los_Angeles Asia/Tokyo; do
  TZ="$zone" node --test apps/edge/worker/tests/worker.test.mjs
done
OBSERVE_60=1 node apps/edge/worker/tests/browser.mjs
```

浏览器脚本只使用临时目录、独立无头离线配置、虚构时钟、真实扩展源 IndexedDB 及远期测试闹钟。系统通知、点击输入、声音和业务到期时间使用替身。tests/faults.mjs 仅注入临时 Worker，不能打包。定时等待只用于测试或有界操作。不得在个人配置加载该夹具。

## 2026-12-21 作者自测结果

基于 codex/t-33-edge-alert 的 bcc4c2d 加未提交输入。ZIP、49+9 清单、架构、模型和通知三个冻结稿 SHA-256 核对一致。macOS 15.7.3，Edge 159.0.4402.72。

| 验证范围 | 观察与结论 |
|---|---|
| 编译和根回归 | 根类型检查、构建、存储及 Worker 严格编译通过。根 20+3+43×3＝152 项次，存储快照 6/6 |
| Worker 替身 | 上海、洛杉矶、东京各 41/41 条测试断言通过，含上述已知反例。覆盖 TC-08～16、24、26、27、33、39～42 的规则和故障部分。600000 ms 有效，600001 ms、北京跨日禁发。验证改排拦截、缺口部分更新和全补取消、认领失联不接管、晚回执、双渠道互斥、QA-03 |
| DEF-0703、1103、R2-01 | 误用全局版本 STALE，零增版、无播放许可。拒绝历史改排、额外字段与整包，已存版本不变。原生关闭时同一提交读回 native、unverified 两种结果 |
| 无头 Edge | 非业务页、预览和复制相同 URL 的普通标签页均被拒绝。三个时间同窗保持 60 秒，重载零重播，Enter 确认。另窗原生关闭记 native。两次点击复用目标页，未观察到 HTTP(S) 请求。真实闹钟远期登记及逐次读回 65 次（开关边界专项前计数），双关撤销，非自然触发样本。真实 IndexedDB 两开关各测 -1、0、+1 ms，均仅 -1 ms 可调用 |
| QA-06、TC-42 | 首键和合并键的 rendered、sound 分别注入未达、拒写、写成丢响应，共 12 组。两组受控交错分别让首键声音拒写或延迟回执，第二键写入挂起时提交新增第三点。两组各 8 次负向读后按预期超时，第二键仍 attempted。释放后旧编辑基准 CONFLICT，重读后重新提交成功，三键同会话、三个时间可读、三次模拟播放、下一点 09:00。延迟回执未改写新列表 |
| 过程失败 | 沙箱内首次 Edge 启动 SIGABRT，获准在临时离线配置重跑。初次连续点击出现两个目标页，新增有界等待目标文档出现后复跑通过。T06-R2-02 静默覆盖仍受限 |

## 回退与后续

本次保持正式 manifest、entry、构建及共享文件原样。回退仅撤下本次后台差异，保留首轮 121 项包和送验指纹，恢复入口断开状态。若已集成，先停用对应版本并保留原库和全部占键，恢复断开的入口，不回写旧快照。交 QA 独立复验后由 PM 签收。建议 QA 把 R2 两项、QA-06 和跨代反例并入测试计划。T-24 需联测正式打包、工具栏真实来源、快速连点、9,125 条账本与临近到期、跨月定位、无障碍和权限提示。自然到期、OS 横幅及听感、退出、休眠、真实重启、升级和 Windows 均无本次结论。
