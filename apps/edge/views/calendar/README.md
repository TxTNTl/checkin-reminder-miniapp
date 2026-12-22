# T-13 月历交接

Edge-13 · FR-002、NFR-004，关联 FR-003、FR-004、NFR-001、NFR-002。建议 IN_REVIEW，交 PM 验收。沿用 [ADR-32](../../../../docs/management/DECISIONS.md#edge-batch) 与 [v1.0.0](../../../../docs/management/reviews/T06_FREEZE.md)。只改本目录，不含正式入口。

## T-24 接入

弹出面板和独立页都加载本目录 style.css，在 `<div class="shell"><main></main></div>` 的 main 上各建一个 [CalendarController](controller.ts)。面板宿主应给足 360～400 CSS px 可用宽度和纵向滚动。只打包运行模块和样式，测试目录、截图和自测配置不入包。保留 T-36 的 [Calendar、CalendarState](index.ts) 和 [dom](dom.ts) 接口，内存预览仍可直接调用。

```ts
const calendar = new CalendarController(main, port)
await calendar.mount()
if (route) calendar.locate(route.kind, route.date)
```

- `port.readStable()` 请求 Worker 核验后的稳定读数。适配层只在旧写已终结、允许继续编辑时返回 CalendarView，其他情况返回含 code 的错误。禁止用普通缓存、空表或等待超时推定已恢复。首次读取失败显示异常页。数据集更换必须由宿主确认后销毁旧实例，重新挂载。
- CalendarView 是本地适配入参。datasetId、revision、完整 shifts（含历史、按 order 和 version 升序）、schedules 及 nextCheckinAt 来自同一已验证版本。asOf 是计算这份视图的绝对毫秒，用于北京日及历史解析。关闭或无下一点传 null。勿传 nextAt、账本或跨上下文函数。页面用 T-08、T-09 本地生成月格、缺口及 resolve。宿主负责检查 Worker 回包结构并按平台状态提示渠道限制。
- `port.submit({ datasetId, baseRevision, intent })` 只接收 `{ type: "cycleDate", date }` 意图。T-24 添加外层 editRoster 类型并映射结果为 `{ status: "APPLIED" | "UNCHANGED", view }` 或 `{ code }`。view 必须是权威版本，禁止推算 revision 或用点击时间生成生效点。适配层负责确认来源和关联请求，存储、提醒和未知隔离由 Worker 负责。
- 逐项等待回执。日期格右上角的空心圆表示日期仍有待核实修改。待保存时只预演短标和详情，顶部计划与缺口以已确认版本为准。明确失败、冲突或历史写入被拒后取消剩余点击、回到上次确认状态并重读。写入返回 WRITE_UNKNOWN、断线、超过 15 秒或成功版本不可信时保留预演并只读。重新检查只读，不自动重放。15 秒是本页等待上限，不是事务中止证据。迟到的 Promise 不能解除隔离。
- `openShifts()` 和可选 `openSettings()` 交宿主切页。返回同一实例调用 `await calendar.mount(true)` 保留月份并重新读取，外部变更用 `refresh()`。可见时在下一打卡或北京午夜取较早者刷新，恢复可见也会重读。页面销毁调用 `dispose()`。关闭面板会丢弃还没发出的本页点击，已发意图由 Worker 独立处理，重开必须稳定重读。
- Worker 核实通知后将打卡 day 或缺失 targetDate 交 `locate("checkin" | "missing", date)`，失效传 null。宿主先挂载或刷新。定位、方向键、月份导航和缺口入口均不触发改排。已补齐目标会列出当前剩余缺口。

## 隔离复跑

先按[共同约定](../../../../docs/agents/PROMPTS.md#edge-parallel)解压基线并核验 49 + 9 项，保留 src、work 变量。仅叠加本目录。使用已有 npm 缓存、Edge 和外部 Playwright，PLAYWRIGHT_PATH 可指向本机 playwright/index.mjs。脚本以离线浏览器上下文拦截虚拟地址，文件仅来自隔离副本。

```sh
cd "$work"
cal=apps/edge/views/calendar
cp -R "$src/$cal/." "$cal/"
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run typecheck
npm test
node_modules/.bin/tsc -p "$cal"
node "$cal/tests/browser.mjs"
node poc/roster-preview/build.mjs
node poc/roster-preview/browser-test.mjs
```

## 实测与边界

macOS 无头 Microsoft Edge 159.0.4402.72，Node 24.24.0、npm 11.6.2、TypeScript 5.9.3。基线 codex/t-33-edge-alert @ bcc4c2d，PM ZIP 及三份契约指纹匹配。根类型检查、独立严格编译、根回归 152/152（20 + 3 + 三时区各 43）、T-36 原预览脚本通过。浏览器注入洛杉矶设备时区、虚构时钟和[内存回调](tests/fixture.mjs)。专项[断言](tests/browser.mjs)和[运行记录](tests/evidence/results.txt)可复核。复跑截图在隔离副本 dist/calendar-test/screens。

| 用例 | 观察 |
|---|---|
| TC-05、06 | 北京当月、周一首列、昨日只读，白班→晚班→休息→早班→培训→未设置。跨年午夜更新今天与焦点，打卡时刻后更新下一点 |
| TC-07 | 鼠标三连点立即显示[待保存的休息](tests/evidence/pending.png)，首个回执前只发一次，基准依次 7、8、9。覆盖 UNCHANGED、跨日期部分成功后[失败回滚](tests/evidence/rollback.png)、冲突重读、逆序读回、断线、超时迟到、旧版本和错误数据集。[未知结果](tests/evidence/unknown.png)只读，重新检查没有写入 |
| TC-13、16 | 今天休息且明天白班显示明天 09:30。五日全排、再次清空、[跨月](tests/evidence/route-2026-05-02.png)、[跨年](tests/evidence/route-2027-01-03.png)、目标已补和失效回今天均有断言，定位零提交 |
| TC-32、UX-36-01 | 2026 年 8 月六行，[360×600](tests/evidence/six-360.png)、[400×600](tests/evidence/six-400.png) 首屏计划底边 98 px、月格底边 493 px。按钮宽高均至少 44 px，无横溢。另测[短窗](tests/evidence/short.png)、[独立页](tests/evidence/six-980.png)、[强制颜色](tests/evidence/keyboard.png)、Tab、方向键、Enter 按住、空格与可访问名称 |

未跑真实扩展弹出面板、Worker 消息、持久化、权限、外发、系统读屏或 Windows。截图是实际 Edge 视口测试，通知参数由回调模拟。大量自定义班次和短窗允许纵滚。请 PM 将计划首屏、连点中途失败、未知复查和跨月零提交纳入 TC-07、16、32 的集成复测。T-24 另测大账本延迟、关面板时待提交项及重开一致性。P1 撤销归 T-26。若回归，停止接入此模块，按 58 项原始包在隔离副本复现 T-36，保留存储及占键。
