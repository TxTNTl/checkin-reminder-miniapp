# T-18 · 提醒设置与通知状态

Edge-18 交 PM 和独立 QA，建议 IN_REVIEW。对应 FR-004、FR-005、NFR-004，联动 R4～R6、NFR-002。仅持有本目录写锁，未更改公共台账。基线为 codex/t-33-edge-alert @ bcc4c2de377e69e4020eea5e8a80f883eea0f8a2 加 [PM 的 58 项输入](../../../../docs/management/reviews/T11_R2.md)。ZIP、两份清单、49 + 9 个文件及 [v1.0.0 契约原稿](../../../../docs/management/reviews/T06_FREEZE.md) 指纹匹配。仅在临时副本构建。未接正式入口，未发布。

## T-24 接入

用 [index.ts](index.ts) 导出的 `mountSettings(root, ports)` 挂载到月历使用的 main 容器，返回卸载函数。沿用 [calendar/dom.ts](../calendar/dom.ts) 和月历基础样式，之后加载 [style.css](style.css)。编译入口 index.ts 和 session.ts，保留相对模块路径。打包排除 tests、证据、说明及专项配置。页面无存储、调度、通知或播放调用，无新增依赖和权限。

[SettingsPorts 和 SettingsView](session.ts) 是本页注入类型。T-24 在可信扩展页按 [T-17 接口说明](../../worker/README.md) 校验并转换回执。跨上下文只传数据。按以下方式映射，不把回调、视图或整个设置对象发回 Worker。

| 回调 | T-24 适配与行为 |
|---|---|
| read() | 挂载、冲突和手动重新检查使用 `{op:"view"}`。只接受 Worker 已排除未决覆盖的 READY + view。消费 datasetId、revision、settings 四项可编辑值、warning、missed、recent。返回原错误码时不补默认值 |
| edit(message) | 原样转发 `{type:"editSettings", datasetId, baseRevision, patch}`。每次只传 checkinEnabled、missingEnabled、checkinMode、popupSound 中被修改的一项。返回 APPLIED 或 UNCHANGED，保留 datasetId、revision、view、mayStillReceive。提交后刷新首页投影，Worker 重算计划、保护连续开启起点和已处理键。关闭打卡不改排班与缺失检查 |
| permission() | `{op:"permission"}` 的 READY.permission 映射为 granted、denied 或 unknown。挂载时及用户点检查时只查询，不索权。拒绝或未核实时禁用系统预览，仍可返回月历和选择弹窗 |
| preview({mode, sound}) | 仅点测试时发 `{op:"preview",mode,sound}`，使用已确认的打卡模式，系统模式固定 sound=false。取返回的 code，支持 accepted、failed、unknown、RESULT_UNKNOWN、BUSY、NO_GRANT。独立于 PageMessage，无历史键、真实时间或确认操作。不得换渠道补发 |
| back() | 调卸载函数，重读首页，恢复月份和触发按钮焦点。操作队列进行中暂禁页内返回。工具栏弹出页仍可能被平台关闭，不能假定排队中的操作都已写入。重开由 Worker 稳定读取 |

保存逐笔串行，不合并关开操作。待保存显示草稿，下一笔只依赖上次已确认版本。冲突停止队列并重读，明确写失败恢复上次提交显示，手动复核后才可继续。丢响应、无效成功回执、WRITE_UNKNOWN 均保留现场、标注未核实、停写并禁用测试。重新检查只读，旧版本或跨数据集不能解锁，稳定读取成功也不补报原提交成功。页面对每个回调设 8 秒等待上限，超时不取消底层操作，不自动重试。该值是页面保护措施，未改变 R4～R6。T-24 须让各页共同遵守 Worker 隔离状态，不能凭普通缓存解锁。页面将 mayStillReceive、错过提醒、权限、弹窗、声音和后台登记故障分别提示，受理不等于实际看到或听到。

## 隔离复跑

先执行[共同约定](../../../../docs/agents/PROMPTS.md#edge-parallel)的基线步骤，保留 src 和 work 变量。使用已有 npm 离线缓存和仓库外 Playwright，必要时用 PLAYWRIGHT_PATH 指向其 index.mjs 绝对路径。

```sh
cp -R "$src/apps/edge/views/settings" "$work/apps/edge/views/"
cd "$work"
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run typecheck
npm test
node_modules/.bin/tsc -p apps/edge/views/settings
node apps/edge/views/settings/tests/browser.mjs
```

根测试包含 build，产出本专项导入的 T-10。专项编译和新截图只在临时副本 dist/t18 下。浏览器用独立临时配置，离线拦截虚拟页面地址，资源来自编译结果、两个本地样式表和[虚构回调](tests/fixture.mjs)。不加载其他并行任务。

## 作者自测 · 2026-12-21 北京时间 22:08

macOS 15.7.3，Node 24.24.0、npm 11.6.2、TypeScript 5.9.3。根类型检查、独立严格编译均通过。根回归 152/152（20 + 3 + 三时区各 43）。无头 Microsoft Edge 159.0.4402.72，离线、静音，浏览器时区 America/Los_Angeles。[脚本](tests/browser.mjs)最终 10 组断言通过，见[实际输出](tests/evidence/results.txt)。首次沙箱内 Edge 启动 SIGABRT，改用获准的独立临时配置。诊断文案分行后原单行正则失配，修正为跨行匹配后全量复跑。未观测到意外页面请求或页面错误。

| 用例 | 页面实测及证据 |
|---|---|
| TC-15、39 | [默认状态](tests/evidence/normal.png)两开关独立，缺失固定北京 20:00 检查明天起 5 天，仅系统通知。取真实 UI 开启补丁，替身提供 2026-12-18 检查前 1 ms、整点、后 1 ms、后 1 分钟的提交起点，T-10 仅首组当日到期。同刻双键迟到 5 分钟可计算，已占键改模式后到期集为空 |
| TC-17、20 | [权限拒绝](tests/evidence/denied.png)与未核实均禁用系统测试，可返回、切弹窗、手动复查。恢复后无自动测试。离线页面仍可发本地回调 |
| TC-20、39 | [连续六次切换](tests/evidence/queued.png)首笔挂起时仅调用一次，释放后严格按 7～12 提交，逐条校验完整请求无额外字段。[保存完成](tests/evidence/saved.png)与重新挂载按回调权威值展示 |
| TC-20、NFR-002 | [写失败](tests/evidence/failed.png)回滚，冲突重读后用版本 10。验证 UNCHANGED、已发起提示、断联、旧回执、损坏读。[结果未知](tests/evidence/unknown.png)保留选择并提示后一笔未提交，连续复查不重放。模拟超时后重读至 12，迟到的版本 8 回执未覆盖当前值 |
| TC-32 | 360 和 400 CSS px，600 px 高，允许纵滚。检查横向溢出、44 px 操作高度、Tab、空格、Enter、方向键、[强制颜色与焦点](tests/evidence/keyboard.png)、[排障说明](tests/evidence/help.png) |
| TC-40～42 | 系统与静音弹窗预览参数分别核对。已有窗口 BUSY、窗口失败、结果未知和权限变化不自动重试，预览前后模拟视图相同。[异常提示](tests/evidence/diagnostics.png)覆盖错过、后台待恢复、声音受限与结果未知 |

## 待复验与回退

以上为真实 Edge 页面操作加注入回调。未验证真实 Worker、扩展来源、数据库、系统权限切换、断网设备、自然到期、合并与关窗、声音、横幅、读屏或 Windows。TC-15 补齐复核、TC-39 实际持久化与送达、TC-40～42 真实窗口和故障联测由 T-17、T-24 及 QA 按授权完成。建议 QA 将上述超时和旧响应反例纳入正式回归。macOS 仅限设备清醒、保持目标配置窗口、允许通知且无专注抑制，退出、关最后窗口及休眠可能延迟。无发布结论。

PM 独立复核后决定状态和解锁。当前回退可不纳入本目录。集成后先断开设置页路由与回调，保留原库、版本和占键，禁止用旧快照覆盖。
