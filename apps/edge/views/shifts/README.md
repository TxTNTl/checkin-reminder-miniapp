# T-15 · 班次管理

Edge-15 作者自测，2026-12-21。FR-001、NFR-004，关联 R2～R4 和 DEF-0704。建议 IN_REVIEW，待 PM 独立复验。基于 [ADR-32](../../../../docs/management/DECISIONS.md#edge-batch) 和 [T-11 第二轮签收](../../../../docs/management/reviews/T11_R2.md) 指定的 58 项，分支 `codex/t-33-edge-alert`，HEAD `bcc4c2d`。ZIP 及 49 + 9 项 SHA-256 均匹配。隔离副本只叠加本目录。

## T-24 接入

从 [index.ts](index.ts) 导入 `mountShiftManager(root, initial, adapter)`，先加载月历基础样式，再加载 [style.css](style.css)。页面用原生表单。旧 `shiftManager` 签名保留给 T-36 内存预览。两者共用表单与校验。下列接口是本地回调，类型见 [session.ts](session.ts)，公共契约沿用 v1.0.0。

| 参数或回调 | T-24 责任 |
|---|---|
| initial 与返回的 refresh(next) | 传入可信、可编辑的 ShiftView。由同一次权威读取构建 CalendarState 加 datasetId、revision。shifts 只含按序的最新活动版本，schedules 按北京日期升序且包括过去。resolve(date) 在本地按该视图的历史版本解析。北京跨日或同数据集更新时送入新视图。旧版本忽略。换库需卸载原视图并重新挂载，禁止跨库套用草稿。 |
| adapter.newId() | 同步取一个未用过的稳定 ID。可预先从 Worker 取得，重建同名班次也要换 ID。 |
| adapter.save({ datasetId, baseRevision, intent }) | 只将三个字段与 type 为 editRoster 的消息类型交 Worker。intent 限 createShift、replaceShift、deleteShift。定义只含 type、id、name、label、color、times，删除只含 type、id。Worker 负责复核及提交、归档、分钟变更和调度。适配层用实际返回值刷新页面共享状态。 |
| 成功 | 返回 `{ status: "APPLIED" 或 "UNCHANGED", view }`。view 携带实际数据集和提交版本，前者须前进，后者须与基准相同。禁止拼接预测版本。迟到低版本、跨库回执、消息失联按结果未知保护。 |
| 失败 | 返回 `{ code }`。IN_USE 必带正整数 referenceCount 和有效 nearestDate。CONFLICT、STALE、INVALID_REFERENCE、WRITE_FAILED 会重读，草稿保留，班次版本变化需显式核对。保存中禁止第二次提交。 |
| adapter.reload() | 只执行稳定重读，成功返回 ShiftView，无法确认时拒绝 Promise。WRITE_UNKNOWN 或损坏时页面锁定，点“重新检查”仅重读，普通刷新不解锁，不自动重放。T-24 和 Worker 需在整个数据集执行停写、停发和恢复，消息超时须有界返回。 |
| adapter.back(date?) | 无日期时回原月份及焦点。有日期时只定位，历史日只读。不执行切换。切出前卸载本视图，编辑草稿只驻留当前表单，离页或关闭不持久化。 |

## 可复跑验证

从仓库根按[并行共同约定](../../../../docs/agents/PROMPTS.md#edge-parallel)解包并检验，沿用其中的 src 和 work。使用现有离线 npm 缓存，PLAYWRIGHT_PATH 指向仓库外的 Playwright index.mjs。测试用独立无头 Edge 临时配置。没有自动化代码进入产品。

```sh
cp -R "$src/apps/edge/views/shifts/." "$work/apps/edge/views/shifts/"
cd "$work"
npm ci --offline --no-audit --no-fund
npm run typecheck
npm test
node_modules/.bin/tsc -p poc/roster-preview --module ESNext --moduleResolution Bundler --verbatimModuleSyntax --lib ES2022,DOM --outDir dist/t15
node poc/roster-preview/build.mjs
node poc/roster-preview/browser-test.mjs
node apps/edge/views/shifts/tests/browser.mjs
```

macOS 15.7.3，Node 24.24.0，npm 11.6.2，TypeScript 5.9.3，Edge 159.0.4402.72。根检查与构建通过，根回归 152/152（20 + 3 + 上海、洛杉矶、东京各 43）。基线预览脚本全部通过，含只读定位、六行月、跨午夜及归档。首次沙箱启动 Edge 收到 SIGABRT，获准隔离启动后通过。针对正式 DOM 库的编译曾报 NodeList 迭代依赖，已改用 forEach，最终两种编译和浏览器脚本均退出 0。

[专项脚本](tests/browser.mjs) 于北京时间 2026-12-21 21:48 运行。Edge 设备时区模拟洛杉矶，zh-CN，业务时钟固定为虚构北京日期。使用真实 DOM、原生控件、T-36 PreviewRoster 和注入的异步回调。无页面异常或意外请求，未发通知。以下均为作者自测通过，截图由浏览器全页采集，复跑输出位于隔离副本 dist/t15/screens。

| 用例 | 输入、观察和截图 |
|---|---|
| TC-01、02 | [默认与自定义行](tests/screens/list.png)，休息改名后仍无时间操作。空白、超长、不可见字符、重名、标识冲突、[重复 07:06](tests/screens/duplicate.png) 和 24:00 均零提交。18:00、07:05 自动排序后改为 07:06。延迟时再次提交仍仅一次。删除全部时间、重挂载、无引用删除通过。 |
| TC-03、04 | [编辑影响 2 天](tests/screens/editor.png)。12 月 18 日中午修改后，17 日为早班 v1、18:30，18、19 日为晨班 v2、19:00。[活动引用阻止删除](tests/screens/in-use-360.png)，只定位 18 日。移除活动引用后[确认归档](tests/screens/archive-360.png)，[最近历史日](tests/screens/history-360.png)仍可查看，同名重建 ID 不同。另注入 IN_USE 4 天、最近 21 日，正确定位。缺字段时无定位。跨午夜后活动引用由 2 天变为 1 天。 |
| 异步与 TC-32 | [失败留稿](tests/screens/failed-360.png)、[冲突核对](tests/screens/conflict-360.png)、[回执丢失](tests/screens/unknown-360.png)及重复复核。明确失败与冲突后的三次提交基准为 7、7、8。结果未明、断连、异库与迟到响应均锁定。360×600、400×780 检查横向溢出和 44 px 操作区，[键盘与强制颜色](tests/screens/keyboard-360.png)检查 Tab、Enter、方向键和选中态。 |

### R4 与 T11_R1 对照

2026-12-18 北京 07:00 排晚班，08:01 从表单新增组合班。测试夹具通过 T-36 意图改排，读取 T-09 生成的分钟，在 Node 中用 T-10、空处理键复算资格。班次页面只提交创建意图。

| 操作 | 08:00 起点 | 08:15 起点 | 08:01:00.021 的结果 |
|---|---|---|---|
| 08:01:00.020 直接换班 | 07:00:00.000 | 08:01:00.020 | 08:00 进入 due，下一点 08:15 |
| 另行清空后在 .021 重排 | 08:01:00.021 | 08:01:00.021 | due 为空，08:00 为 NOT_EFFECTIVE，下一点 08:15 |

## 限制与交接

本轮未测正式入口、真实 Worker、存储重启、通知、VoiceOver 或 Windows。重挂载由同一内存实例供数。T-24 需联测真实重开、冲突与跨页只读、历史定位和新 ID 来源。建议 PM 将冲突核对、未知复核与两种换班对照补入 UI_UX 和测试计划。回退时保持正式入口断开，仅在授权目录恢复 58 项基线内两份原文件并移出本次新增文件，不回写数据或改其他并行任务。
