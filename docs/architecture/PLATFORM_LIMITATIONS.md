# 平台证据与可行性

查阅日期 **2026-12-18**，适用于本页全部链接。以下为公开文档调研，未登录目标账号、未申请模板、未部署、未实测。官网只证明接口及公开条件。发版前由平台负责人复查链接、版本、账号后台和账单，变化交 PM 记入[决策](../management/DECISIONS.md)。涉及运行效果的结论必须附[测试证据](../testing/TEST_PLAN.md)。

## 微信小程序

| 证据 | 对产品的约束 |
|---|---|
| W1 [运行机制](https://developers.weixin.qq.com/miniprogram/dev/framework/runtime/operating-mechanism.html) | 普通小程序切后台会挂起 JS，当前文档描述约 5 秒，随后可能销毁。定时器只能辅助前台展示，不能承担离线提醒。 |
| W2 [订阅消息](https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/subscribe-message.html)、[获取类目](https://developers.weixin.qq.com/miniprogram/dev/server/API/mp-message-management/subscribe-message/api_getcategory.html)、[类目模板](https://developers.weixin.qq.com/miniprogram/dev/server/API/mp-message-management/subscribe-message/api_getpubnewtemplatetitles.html)、[账号模板](https://developers.weixin.qq.com/miniprogram/dev/server/API/mp-message-management/subscribe-message/api_getwxapubnewtemplate.html) | 公众平台配置模板。按账号所属类目查公共模板及已选列表，type 2 为一次性、3 为长期。分别核查打卡和排班缺失的真实场景、标题、字段、示例、频率和审核资格。只有实际适用且获准的长期模板才可规划持续发送，不能推定个人工具有资格。 |
| W3 [请求订阅](https://developers.weixin.qq.com/miniprogram/dev/api/open-api/subscribe-message/wx.requestSubscribeMessage.html) | 本项目只在用户明确点击订阅时调起。一次性与长期不能混用，同名会过滤。当前页面列出单次最多 5 条且旧客户端有限制，产品每次只请求一个匹配模板。逐模板检查 accept、acceptWithAlert、acceptWithAudio 或 reject、ban、filter，回调 success 本身不代表同意。20004 表示总开关关闭。 |
| W4 [读取设置](https://developers.weixin.qq.com/miniprogram/dev/api/open-api/setting/wx.getSetting.html) | withSubscriptions 返回范围有限，模板项受“总是保持以上选择”影响。缺项为未知，记住选择不等于长期订阅。不能据此推算剩余次数。 |
| W5 [发送订阅消息](https://developers.weixin.qq.com/miniprogram/dev/server/API/mp-message-management/subscribe-message/api_sendmessage.html) | 仅服务端调用，需接收者 OpenID、模板 ID 和合规数据。page 可带参数跳本小程序。43101 可能未订阅或次数耗尽，40037 模板无效，47003 参数错误。W2 有异步结果事件，接口受理不证明用户看到。 |

**可行性判断**。一次性按每人每模板一次有效订阅对应一条机会保守设计，四个打卡点需要四次有效机会。不能把一次多模板申请当作同一模板的多次授权。长期模板仍受用户关闭、场景、频控和平台审核约束。公开页无法确定本账号是否能用两种用途或实际累积额度。先查资格，再用获准测试账号核实授权、消耗、撤回与重复下发边界，禁止靠换类目、套用无关模板、循环弹窗绕过限制。

| 每种用途单独判定 | 可交付体验 | 代价与建议 |
|---|---|---|
| 适用长期模板且试发通过 | 授权有效时云端按计划尝试发送 | 中，需云服务与监控，首选 |
| 只有一次性 | 明示仅覆盖下一次有效机会，用户主动补订。无机会时仅在应用内提示 | 中，反复交互成本高，不能宣传连续值守 |
| 无匹配模板或主体不符合 | 月历、本次打开时的今日计划与缺失提示，推荐使用 Edge 辅助 | 低，关闭对应推送入口。若两种均不可用，停建发送后端，重新确认小程序发布定位 |
| 尚无账号证据 | 状态为未验证，保留验证任务 | 不以模拟成功放行，不预购资源 |

## Microsoft Edge 桌面版

| 证据 | 对产品的约束 |
|---|---|
| E1 [微软 API 支持表](https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/api-support)、[MV3 迁移](https://learn.microsoft.com/en-gb/microsoft-edge/extensions/developer-guide/migrate-your-extension-from-manifest-v2-to-v3) | Windows 和 Mac 的 MV3 支持 alarms、notifications、storage。使用事件驱动的后台 Service Worker，界面关闭后任务归后台。 |
| E2 [微软后台策略](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-browser-policies/backgroundmodeenabled) | Windows 策略可允许关最后窗口后保留进程，也可被禁用，文档明确该策略不支持 macOS。关窗口、进程退出、系统重启需分开验证。不能要求自动启动或修改组织策略。 |
| E3 Chromium 参考 [Worker 生命周期](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)、[alarms](https://developer.chrome.com/docs/extensions/reference/api/alarms) | Worker 空闲可终止，事件可再唤起。Chrome 120 起周期下限 30 秒，实际执行可任意延后。闹钟不唤醒设备，恢复时重复闹钟可能合并。新版 Chrome 的 persistAcrossSessions 不作为 Edge 依赖，重启或更新后查验重建。 |
| E4 Chromium 参考 [notifications](https://developer.chrome.com/docs/extensions/reference/api/notifications)、[storage](https://developer.chrome.com/docs/extensions/reference/api/storage) | 声明权限后用 getPermissionLevel、create、onClicked 等。系统专注模式、通知中心或策略仍可能阻止展示。local 随扩展移除而清除，不能当作备份。 |

E3、E4 为 Chromium 兼容性依据，具体成员、最小间隔、受限权限和通知行为须在两套 Edge 稳定版实测。仅依赖本地数据时断网可工作。进程彻底退出无执行者，系统重启后要等对应浏览器配置文件启动。采用[恢复与补发](NOTIFICATION.md)，成本低。若必须在关机或关浏览器时持续提醒，需要另选有独立送达能力的设备渠道；桌面常驻程序要额外安装、签名和维护两个系统，仍无法让关机设备显示通知。统一后端本身也无法唤醒已退出的扩展。均不列入 MVP。

## 云与费用（历史备选，预算为 0 元，当前不启用）

- C1 [CloudBase 定时触发器](https://docs.cloudbase.net/cloud-function/timer-trigger)支持七字段 Cron，配置需单独部署。拟用每分钟一次全局扫描。表达式粒度不能证明准点，PoC 核对实际间隔、重入、超时、索引和环境配额。
- C2 [创建环境](https://docs.cloudbase.net/quick-start/create-env)、[资源点计费](https://docs.cloudbase.net/quick-start/resource-point)列出开发体验限制和个人版 19.9 元/月、40,000 点等示例。正式环境按付费预算，实际价格、可购资格及超额规则以目标账号、区域和购买页为准。不能按永久免费估算。
- C3 [Edge 开发者注册](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/create-dev-account)注明提交扩展无注册费。仍需准备商店资料、隐私说明、双系统测试与审核维护。微信主体认证、备案适用性、类目材料和费用按实际主体在[公众平台](https://mp.weixin.qq.com/)核对，未计入云套餐，不预设通过或免费。
- 月成本估法为套餐基价加超额计算、读写、存储、网络与日志，再加可能的认证、运维和测试成本。30 天约 43,200 次定时触发，另计分页、用户写入和实际尝试。例：100 名开启用户每天各 4 个点和 1 次检查，30 天最多产生 15,000 个业务候选（不含重算），授权不足时实际外发更少。用 PoC 单次耗时、内存、读写量和峰值并发回填计费器，不能把调用数直接等同资源点。设置预算告警、确认超限行为，超预算先停新开通并告知用户，禁止静默漏发。

## 当前验证入口与免费手机候选

- [微软本地加载指引](https://learn.microsoft.com/en-us/microsoft-edge/extensions-chromium/getting-started/extension-sideloading)支持在扩展管理页打开开发人员模式并加载解压目录。仅用于受控测试，不改组织策略，不假定自动更新。
- [iCalendar 标准](https://www.rfc-editor.org/rfc/rfc5545.html)定义事件和闹铃的表达方式。标准字段不能保证客户端导入后保留提醒。只验证指定时间点，调班需手动清理旧日程。
- iPhone 先测本机日历能否打开小样并保留提醒。备选为[苹果 Mac 日历导入](https://support.apple.com/zh-cn/guide/calendar/icl1023/mac)到单独日历后，在用户已启用的同一日历账号下观察手机。仅“我的 Mac”不会自动传到手机。
- Android 先测设备自带日历。可选的[Google 日历官方导入路径](https://support.google.com/calendar/answer/37118?hl=zh-Hans)从电脑导入 ICS，不能假定每台 Android 都有 Google 服务或支持直接打开文件。第三方日历账号可能同步事件，实验须单列此条件，不默认上传排班或要求新账号。
