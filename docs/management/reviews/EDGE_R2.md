# T-17 二轮独立复验与 T-24 交接

2026-12-22，PM 非作者复验。FR-002～005，NFR-001～003。按 [首轮裁决](EDGE_R1.md) 和 ADR-33 关闭 DEF-1701、DEF-1702，T-17 签收，释放 Worker 写锁。

## Windows 基线

初始 main 位于 2adb5bc。git ls-remote --heads origin 确认交接分支 codex/t-33-edge-alert 最新为 797d182c9d429c9e5405721906b43182fab1415c，git fsck --full 未报错，切换前工作区干净。复验分支 codex/t-17-win-review。Mac 未入库的首轮 ZIP 和旧脚本不在 Windows，修前失败沿用[作者对照日志](../../../apps/edge/worker/tests/R2-results.txt)和首轮 PM 记录，未重新运行旧版。

- 在 Windows 原工作树为 CRLF。用 `git -c core.autocrlf=false archive --format=zip -o dist/baseline.zip 797d182` 解到独立的中文带空格目录。按 LOCAL_INPUTS、STORE_R2_INPUTS、EDGE_R1_INPUTS、WORKER_R2 顺序同名覆盖，逐文件验 SHA-256，123/123 一致，含三个视图 51、Worker 19。修后清单 SHA-256 为 `9cb49247cf05e64c7c0a004b5c0a2cc4dba5c43416072c28ab153796738e0ae1`。
- Git 2.56.0.windows.4、Node 24.24.0、Edge 159.0.4402.72。环境无全局 npm，在 dist/tools 局部使用 npm 11.6.2、playwright-core 1.57.0，不改变工程依赖。npm ci --ignore-scripts --no-audit --no-fund 后 TypeScript 5.9.3 严格检查、构建和 npm test 152/152，存储 6/6，Worker 上海、洛杉矶、东京各 44/44。命令见[作者说明](../../../apps/edge/worker/README.md)。joint.json 继承 tsconfig.base.json，rootDir 为仓库根，outDir 为 dist/joint，lib 为 ES2022、DOM，include 为 apps/edge/**/*.ts。

## 定向结论

- TC-05、07、20、32、39。在隔离副本运行 entries.mjs，并仅将副本 headless 改为 false 再跑。两种模式各两个独立配置，均由 action.openPopup 打开实际工具栏，标签页并存。标签页写白班和关闭声音到版本 2，面板即时和 450 ms 读取 READY，无 tab、documentId。改晚班和开启声音均 APPLIED，两入口重开读回版本 4，配置间数据集不同。源检查复核了扩展身份、准确地址、唯一顶层上下文及排队前后双 ID。子框架、歧义、错页、伪造载荷均拒绝，未改变快照，负例零通知调用。
- TC-06、16、22。源码核对投影取时，同次 asOf 为 1938034800000，读、写、未变化一致。旧地址有效，非法日期、重复和额外参数拒绝。同日两类模拟点击各两次，仅两个分类目标，已补缺口显示已有排班，快照不变。
- 无头 browser.mjs 开 OBSERVE_60。三点合窗 60 秒、重载不重播、原生关闭、预览隔离、65 次远期登记、开关边界 6 组、回执故障 12 组、QA-06 两组交错（负向读取 7、6 次）通过。临时日志在 dist 下的 entries.log、window.log、browser.log 和各测试日志。
- 时钟、通知、点击输入和声音为替身。未验证系统横幅、实际听感或自然恢复，不计 G1。T06-R2-02 仍有静默迟到覆盖风险，超窗不补，保留可能错过提示。T-24 按[台账](../TASKS.md)单独接入，T-27 再测。回退停用候选，保留数据库及已占键，恢复断开入口，禁止回写旧快照。
