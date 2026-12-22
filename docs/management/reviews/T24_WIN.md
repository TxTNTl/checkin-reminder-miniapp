# T-24 · Windows v0.3.0 内部候选

2026-12-22，PM／集成，codex/t-24-edge-win @ 797d182 加工作树未提交差异。上游 [T-17 已签收](EDGE_R2.md)。本项提交复核，未自行签收，未发布。FR-001～005、NFR-001～005，契约 v1.0.0 未变。

## 交付与回退

- [安装步骤](../../../README.md)。本机 dist/delivery/Checkin-Edge-0.3.0.zip，SHA-256 为 `cecd43841de55179458eb163283a93d406c74e21ddec45f5528cbafcdcf06bed`。同名目录已解压，40 个文件逐项与重新构建的 dist/edge 一致。包内根目录即 manifest.json，无需 npm 即可加载。无 PoC、测试、开发工具、外部服务或账号。
- 正式入口用同一 index.html 支持面板和标签页。Worker 顶层只启动一次。用 asOf、完整历史及 revision 接线，保存按 code 转换，独立解包预览和权限。只加载本地资源，内嵌月历 SVG 构建时转为本地文件。仅 alarms、notifications，无主机权限。清单、CSP、导入和文件白名单由 scripts/check-build.mjs 核验。
- 建议在固定路径和独立配置试用。点击后等保存完成，尤其是连点，关闭面板可能中断还没提交的后续操作。重开先核对，勿盲目再点。若异常先停用，保留目录和 IndexedDB，恢复已验证的同源兼容构建，禁止卸载、清账或降级覆盖。旧实验包与本库不互通。本次不含迁移、撤销和同步。

## 可重复验证

采用 [Windows 环境](EDGE_R2.md)。根目录 npm ci --offline --ignore-scripts --no-audit --no-fund、npm run typecheck、npm test，最终 20 + 3 + 43 × 3 = 152 项次通过。浏览器脚本使用临时配置和虚构数据。PLAYWRIGHT_PATH 为 playwright-core/index.mjs 的 file URL，EDGE_PACKAGE 可指向解压目录。以下命令使用本机 dist/tools 中的临时工具，脚本不打包。

```powershell
$env:PLAYWRIGHT_PATH = ([uri]"$PWD\dist\tools\node_modules\playwright-core\index.mjs").AbsoluteUri
$env:EDGE_PACKAGE = 'dist/delivery/Checkin-Edge-0.3.0'
node tests/edge/reopen.mjs
node tests/edge/candidate.mjs
```

- TC-01、05～07、16、32、33、37、39～42 部分。真实工具栏与独立页、360 px 宽度、快速四次切回未设置、面板写今日白班、标签页重开、修改提醒时间和开关、缺失与打卡定位、非法地址回首页。临时配置离线，未观察到应用 HTTP(S) 请求。首版脚本连续调用 openPopup 过快失败，改为确认前窗关闭并等原生动画完成后复跑。
- 解压包 reopen.mjs 无头运行。跨年定位零改排，点选后保留原月份，静音预览未增版、未占键。关闭该临时浏览器并用原配置重启，数据集、版本、排班、设置及占键一致。新配置为另一空库。
- TC-08、24、33、39～41 部分。HEADED=1、NATURAL=1 运行 candidate.mjs，在系统当天非临近午夜和缺失检查时段，静音、禁用缺失检查、自然等待打卡点。初次集成构建 13:47，北京时间，关月历、留浏览器窗口，脚本读到时间距计划 +171 ms，一键，确认回执 confirmed。此后仅调整了日历插图打包与页脚提示。


- 最终解压包加 LEDGER=1，13:53。仅在全新临时配置注入 9,125 条虚构历史，四次连点加读回共 1,414 ms。面板 400 × 592，内容宽 400。面板跳转独立页成功。单次点选立即关面板，重开实测落盘一次，不保证未发出的队列保留。另在到期前约 500 ms 连点未来日期四次，月历保持打开。脚本在 +1,380 ms 读到自然静音弹窗，确认后共 9,126 键，最新回执 confirmed。核实的是到期及占键，未断言竞争期间四次改排全部成功。两次耗时均包含页面渲染和自动化观测开销。本机日志 dist/natural.log、dist/ledger.log、dist/t24-final.log。

## 剩余门槛

- 下一步由非作者核对本包，补真实系统通知、用户点击回跳、到期前改排和关闭、多窗口冲突、跨日、休眠、退出、系统重启、升级与读屏。音频全程静音，未验证听感。系统通知测试须另获授权。T06-R2-02 的迟到覆盖风险仍在。Windows 请保留备用提醒。
- [T-02 独立计划](../../evidence/edge-windows.md)不计上述样本。macOS G1 条件不变，本候选未在 Mac 测试。T-24 仍待独立验收，G2、发布回归、分发均未放行。
