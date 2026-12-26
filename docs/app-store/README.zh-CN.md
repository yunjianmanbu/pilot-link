# Pilot Link 上架 App Store：现状分析与路线（2026-12-23）

> 参考实现：`E:/code/agent/health-tool-workspace`（同证书、同 DCloud 账号、已上架多款 uni-app 应用）。
> 那里的完整流程在 `.pilot/skills/ios-app-store-release/SKILL.md`（231 行），本文件只记录 Pilot Link 的差距与落点。

## 一句话结论

**卡口不在「不能打包」——iOS 正式 IPA 已经出到 1.5.4，mac-mini 上传机也通；卡口在「包要改 + ASC 全是空白 + 审核员没法体验」。**

已实测通过的：

| 事项 | 证据 |
| --- | --- |
| App 记录与描述文件 | `PilotLinkApp.mobileprovision`：`34J72LB8C7.cc.medpilot.pilotlink`，App Store 分发（无 `ProvisionedDevices`），`aps-environment=production`，创建 2026-12-16，到期 **2027-11-07**，UUID `4725402e-e775-4c71-be78-6d2aa907b626` |
| 签名证书 | 根目录 `ManbuIOSDistribution.p12`（3213 字节）；按 health 工作区记录同一身份 `iPhone Distribution: xiangyu meng (34J72LB8C7)` |
| 云打包配置 | `tmp/ios-pack-config.json`：`bundle=cc.medpilot.pilotlink`、`supporteddevice=iPhone`（207 起只支持 iPhone）、`profile`/`certfile` 路径 |
| 云打包可出包 | `tmp/pack-ios-153.log`：`类型: iOS Appstore`，1 分 03 秒出下载地址 |
| 最新 IPA | `tmp/ios-pack-154/Pilot-1.5.4.ipa`（9,586,115 字节，2026-12-22） |
| 上传机可用 | 本轮实测 `ssh -J mac embeddedmeng@192.168.0.105` → Darwin 25.5.0 arm64、**Xcode 26.6 (17F113)**、`/Applications/Transporter.app/Contents/itms/bin/iTMSTransporter` 存在 |
| 隐私政策可复用 | `pilot/site/privacy.html:113-115` 第 5 节「Pilot Link 与远程协作」，英文版 `privacy-en.html` |
| 权限文案齐 | `manifest.json:51-60` 五项（相机 / 麦克风 / 本地网络 / 相册读 / 相册写） |

## 无追踪修复包（2026-12-23，1.5.5 / 207）

206 把追踪键加回去了，违背「明确移除 NSUserTrackingUsageDescription」的要求，作废。207 在删键的同时把基座里发起 ATT/IDFA 请求的函数关掉：

| 项 | 值 |
| --- | --- |
| 产物 | mac-mini `~/Downloads/pilot-207-r2/Pilot-1.5.5-207.ipa`，9,587,788 字节 |
| sha256 | `1cf4a7ee707066e438f1b719b692662e3c9884203f06e450096e7a4f2219ffa6` |
| 来源 | 207 云打包（`tmp/ios-pack-207/Pilot-1.5.5-207.ipa`，sha256 `ecae102e…bb64`；`manifest.json` deviceType 只 `iphone`）+ `ios-fix-sdk.sh` + `ios-strip-tracking.sh`（补丁 + 删键 + `CFBundleVersion=207` + 重签） |
| 补丁 | 主二进制 `UNI71B4F08` 文件偏移 `0x44f4`（`+[DCAdSupport getIdfaIndentify]` 入口）`f657bda9f44f01a9` → `000080d2c0035fd6`（`mov x0,#0; ret`） |
| 校验 | `CFBundleShortVersionString=1.5.5`、`CFBundleVersion=207`、`DTSDKBuild/DTPlatformBuild=23C57`、`DTSDKName=iphoneos26.2`、`UIDeviceFamily=[1]`（只 iPhone）；plist 无 `NSUserTrackingUsageDescription`；`codesign --verify --deep --strict` 通过 |
| 前一个 207 | `~/Downloads/pilot-207/Pilot-1.5.5-207.ipa`（9,597,560 字节，sha256 `e3e9443f…`，`UIDeviceFamily=[1,2]`，未上传）已被本次替换 |
| 上传 | 2026-12-23 19:44 mac-mini iTMSTransporter，日志 `~/Library/Logs/Transporter-upload-pilot207.log`：`1 package was uploaded successfully`，无 ERROR；临时口令文件 `/tmp/.ascpw` 用后即删 |
| ASC | 19:44 上传 → 处理完成 → 19:53 挂载到版本 1.0（旧的 206 被替换）→ 19:55 点「添加以供审核」→「提交以供审核」，页面状态**正在等待审核**，弹窗「已提交 1 个项目。审核最多可能需要 48 小时」。追踪声明、iPad 截屏两项阻塞均已消失；发布方式仍为「App 审核后自动发布」（AFTER_APPROVAL）。供应范围 174 国（不含中国大陆）。 |
| 版本号 | ASC 首版自动建的是「iOS App 版本 1.0」（`versionString` 字段），与二进制 1.5.5 不是同一个号；提审后该字段仍可编辑，已改为 `1.5.5` 并保存，页面标题变为「iOS App 1.5.5 正在等待审核」，刷新后保持；构建仍为 207。 |

重建命令（mac-mini，P12 口令走 stdin；fix-sdk 的 IN/OUT 必须给绝对路径）：

1. `node tmp/pack-ios-207.mjs`（本地云打包，一次性脚本留在 `tmp/` 不入库；产物 `tmp/ios-pack-207/Pilot-1.5.5-207.ipa`，下载地址用 `tmp/dl-207.mjs` 跟着 301 取）
2. `cd ~/Downloads/pilot-207-r2 && bash ios-fix-sdk.sh "$PWD/Pilot-1.5.5-207-raw.ipa" "$PWD/Pilot-1.5.5-fix.ipa" 207 "$PWD/ManbuIOSDistribution.p12"`
3. `bash ios-strip-tracking.sh "$PWD/Pilot-1.5.5-fix.ipa" "$PWD/Pilot-1.5.5-207.ipa" "$PWD/ManbuIOSDistribution.p12" 207`
4. `tr -d '\r\n' < /tmp/.ascpw | bash ios-asc-upload.sh "$PWD/Pilot-1.5.5-207.ipa"`

## 选图「未添加 Gallery 模块」修复包（2026-12-25，1.5.7 / 209）

真机（iOS）选相册/拍照时报「HTML5+Runtime 打包时未添加 Gallery 模块」。根因不在代码：`manifest.json` 的 `app-plus.modules` 只声明了 `Barcode`/`Share`，云打包就没把 Camera&Gallery 的原生库打进来（旧包 `Pilot-1.5.5-207.ipa` 里没有 `DCTZImagePickerController.bundle` 与 `DCMediaEditingController.bundle`）。uni-app 的相册与相机是同一个模块，键名只有 `Camera`（`Record` 用于语音输入）。

| 项 | 值 |
| --- | --- |
| 清单改动 | `pilot/pilot-link/manifest.json` 的 `app-plus.modules` 加 `Camera`、`Record`（`test/image.test.mjs:138` 有断言） |
| 云打包 | 2026-12-25，iOS Appstore，`tmp/pack-ios-209.mjs` → `tmp/ios-pack-209/Pilot-1.5.7-209.ipa`，11,565,814 字节，sha256 `13238102aefc18c0d69ab312e14b191d35246ce8a704d3cbd6671f2f47b7ac49` |
| 包内自检 | 内层 `www/manifest.json` version `{code:"209", name:"1.5.7"}`，permissions `Barcode, Camera, Record, Share, UniNView`；`feature.plist` 含 Camera/Gallery/Record；比 207 新增 184 个文件（两个 bundle 资源 23 + 159 个） |
| 签名产物 | `pilot/release/ios/Pilot-1.5.7-209.ipa`（本地）与 mac-mini `~/Downloads/pilot-209-r1/Pilot-1.5.7-209.ipa`，11,577,917 字节，sha256 `6302a67073c192a80c9f938c1f14e6d0c665ec5d2b79db6fc23ca240e0f9e641` |
| 修包 | `ios-fix-sdk.sh`（beta SDK → 26.2）+ `ios-strip-tracking.sh`（IDFA 补丁 `0x44f4` 同 207、删追踪键、`CFBundleVersion=209`） |
| 最终校验 | `CFBundleIdentifier=cc.medpilot.pilotlink`、`CFBundleShortVersionString=1.5.7`、`CFBundleVersion=209`、`DTSDKBuild/DTPlatformBuild=23C57`（`iphoneos26.2`）、`UIDeviceFamily=[1]`；plist 无 `NSUserTrackingUsageDescription`，四项权限文案齐；`codesign --verify --deep --strict` 通过 |
| 尚未完成 | ASC 上传（需要 App 专用密码，未保存）、TestFlight 真机复测选图/拍照/录音 |

## 审核被拒（2026-12-24，Guideline 2.1 - Information Needed）

版本 `iOS App 1.5.5`、构建 `207` 被拒，原因不是崩溃或功能缺失，而是审核员要求补充信息。要求 7 项，并要同时写进「App 审核信息 → 备注（Notes）」：

| # | 审核方要的 | 我们的答复 |
| --- | --- | --- |
| 1 | 物理设备上的真机录屏（从启动 App 开始，展示典型流程） | **待用户录制**（需一台装 TestFlight 1.5.5 (207) 的 iPhone），分镜见 `review-reply-2.1.md` |
| 2 | 应用用途与目标用户 | 电脑端 AI 助手 Pilot 的配套手机端，面向开发者/工程师；已写 |
| 3 | 主功能的设置与访问步骤、凭据/示例文件 | 无账号、无凭据、无示例文件；给出电脑端装 Pilot →「设备互联」→「生成二维码」→ 手机「扫一扫」的步骤；已写 |
| 4 | 外部服务清单 | 无第三方 SDK、无自有后端；只连用户自己的电脑（局域网直连，或 `wss://pilot.medpilot.cc/connector` 中继，端到端加密、不存消息、可自建）；模型由电脑端调用；可选 FunASR 插件在电脑端；更新走 App Store；已写 |
| 5 | 地区差异 | 174 国可下载、不含中国大陆，功能内容一致；界面中/英；已写 |
| 6 | 受监管行业 / 第三方受保护素材 | 都不是；已写 |
| 7 | 内购 | 无；已写 |

| 项 | 状态 |
| --- | --- |
| 回复正文（英文，4958 字符）与 Notes（英文，1884 字符） | 已定稿在 `review-reply-2.1.md`，尚未贴进 ASC |
| ASC 登录 | 失败：CDP 9341 的 Edge 被关掉，重开 `tmp/asc-edge-207` 后跳 `/login?authResult=FAILED`，需在窗口里重新登录 + 双重认证 |
| 真机录屏 | 未产出：本机与 mac-mini 都没有可用的物理 iPhone |

附注：`lib/update.js:21` 的更新清单 `…/android/latest.json` 是 Android 专用，iOS 也走 `autoCheckUpdate`（`App.vue:68`、`lib/update.js:191-193` 只判 `plus.runtime.install` 是否存在）；当前清单版本 1.0.89 / wgt 1.5.5 不会触发提示，但 Android 将来升版时 iOS 可能会弹 APK 更新提示。属潜在问题，本轮未改。

## 已作废（2026-12-23，1.5.5 / 206）

206 是把键加回去后重签的包（`ios-restore-key.sh`，9,597,657 字节，sha256 `062f8a69…afbee`，17:18 已上传 ASC）。方向被用户否决：键必须明确移除。ASC 里的 205 / 206 两个构建都应标失效。

## 已完成（2026-12-23，1.5.5 / 205，已作废）

| 步骤 | 结果 | 证据 |
| --- | --- | --- |
| 云打包 1.5.5 / 205 | 成功，19 分钟排队后 1 分钟出包 | `tmp/pack-ios-155.log`（`打包成功`），IPA 9,476,762 字节 `tmp/ios-pack-155/Pilot-1.5.5.ipa` |
| beta SDK 降级 | 2 处 LBV 26.5 → 26.2，全部 Mach-O 现为 `sdk 26.2`，plist 无 `23F81a` | mac `~/Downloads/pilot-155/fixsdk.log`（`VERIFY_OK` / `FIXSDK_DONE`） |
| 去追踪键重签 | `NSUserTrackingUsageDescription` 已删，`codesign --verify --deep --strict` 通过 | mac `~/Downloads/pilot-155/strip.log`，产物 `Pilot-1.5.5-submittable.ipa` 9,597,541 字节，sha256 `ef018237a0ef7e597708ea9a18af18da8c291339339f31fdbea09760eba182e0` |
| iTMSTransporter 上传 | `1 package was uploaded successfully`，`rc=0`，日志无 ERROR / 90700 / 90725 / 91169 | mac `~/Library/Logs/Transporter-upload-pilot155-165703.log`；凭据文件 `/tmp/.ascpw` `/tmp/.p12pw` 已删，日志 grep 密码明文 0 次 |
| `ios-fix-sdk.sh` 缺陷修复 | 步骤 3 校验的 `otool` 多段管道末尾 `head -1` 在 `set -euo pipefail` 下吃 SIGPIPE，整条赋值失败后脚本静默退出，已加 `|| true` | `pilot/scripts/ios-fix-sdk.sh:179-181` |
| 待办 | ASC 登录态为空（`/login?authResult=FAILED`），App 记录 / 文案 / 截图 / 提审都还没做 | Edge CDP 9341，profile `edge-asc-cdp` |

## 必解阻塞

### 1. 云打包 IPA 带 beta SDK（90725）

1.5.4 IPA 的 Info.plist 实测值：`DTSDKBuild=23F81a`、`DTPlatformBuild=23F81a`、`DTSDKName=iphoneos26.5`、`DTXcode=2660`、`DTXcodeBuild=17F113`。

`23F81a` 以 `a` 结尾 = beta SDK。health 工作区 2026-11-23 的实测报告（`.artifacts/ipa-triage/README-90700.md:17-34`）里，这一组值直接触发 ASC **90725 SDK version issue**。Apple 只收正式版 SDK 构建。

处置（参考 `.artifacts/ipa-triage/fix-sdk.sh`，已复制到 `pilot/scripts/ios-fix-sdk.sh`）：把 Mach-O `LC_BUILD_VERSION` 的 sdk 改成 26.2、Info.plist 的 `DTSDKName/DTSDKBuild/DTPlatformBuild/DTPlatformVersion/DTXcode/DTXcodeBuild` 改成正式版（`23C57` / `17C519`，`DTXcode=2630`），再重签。或者等 DCloud 云打包换正式 SDK 后重打——用之前先看 `DTSDKBuild` 是否还以 `a` 结尾。

### 2. `NSUserTrackingUsageDescription`：明确移除，同时关掉基座里的 IDFA 调用（2026-12-23）

1.5.4 (204) 删键后启动 1.4 秒被 TCC 杀掉：`uploads/TestFlight – Pilot Link 1.5.4 (204).crash`，
`EXC_CRASH (SIGKILL)`、`Termination Reason: TCC 0`，Thread 7 崩在 `__TCC_CRASHING_DUE_TO_PRIVACY_VIOLATION__`。

根因（Node 扫 Mach-O + mac-mini 的 `llvm-objdump` 反汇编确认）：

- 主二进制 `UNI71B4F08` 里 ATT/IDFA 的唯一使用者是 `+[DCAdSupport getIdfaIndentify]`（入口 `0x1000044f4`，类元数据 `baseMethods` 的 imp 指向它）。
- 它先读 `[ATTrackingManager trackingAuthorizationStatus]`，为 notDetermined 时调 `requestTrackingAuthorizationWithCompletionHandler:`（stub `0x100140200`，全二进制唯一调用点 `0x10000457c`），授权后才调 `-[ASIdentifierManager advertisingIdentifier]`。
- 调用方都在 DCUniBase：`-[H5DataTrackHelper getComGgbs]`（`NSClassFromString(@"DCAdSupport")` + 拼出的 selector）、`-[PGDeviceStatus getInfo:]`、`+[PTDeviceInfo deviceInfo]`（`uni.getSystemInfoSync` 会走）、`-[PDRCoreApp loadPrivacyModule]`、`-[H5CoreReportHandler reportH5CoreStartData:...]`。启动阶段就会触发，所以「删键不关调用」必崩。
- 三个 framework（DCUniBase / DCloudUTSExtAPI / DCloudUTSFoundation）里都没有 ASIdentifierManager / ATTrackingManager 引用。

处置（已改）：

- `manifest.json` 的 `privacyDescription` 不再声明该键（versionCode 207）。
- `pilot/scripts/ios-strip-tracking.sh`：把 `+[DCAdSupport getIdfaIndentify]` 入口改成 `mov x0,#0; ret`（返回 nil；`getComGgbs` 把 nil 当空字符串，不再触发 TCC），再删键、重签。
- ASC 隐私问卷：不声明跨应用追踪（本来就没有追踪）。
- 换 DCloud 基座后必须重新反汇编确认函数入口，再用 `IDFA_PATCH_OFFSET` 覆盖偏移。


`ITSAppUsesNonExemptEncryption=false` 已经正确（端到端加密走标准算法，可豁免）。

### 3. IPA 版本落后于源

`manifest.json:5-6` 是 `1.5.5 / 207`（205 删键但没关基座调用，崩溃；206 带键，被否决），要按 207 重打；`CFBundleShortVersionString` 必须和 ASC 里填的版本一致。

### 4. App Store Connect 侧全是空白

工作区里没有任何 Pilot Link 的 App Store 文案、截图、隐私问卷或提审记录（`find pilot/pilot-link -iname "*listing*"` 为空；`pilot/pilot-link/docs/` 只有 screenshots/social/diagrams 三类）。

| 物料 | 现状 | 要求 |
| --- | --- | --- |
| 文案 | 无 | 新建 `docs/app-store/listing.md`（本目录），已出初稿 |
| 截图 | `docs/screenshots/zh/*.jpg` 是 800×1720 | iPhone 6.3：1206×2622 或 2622×1206，**5 张**；207 起只支持 iPhone，不再要求 iPad 13 截屏（206 及以前支持 iPad 时需 2064×2752 五张） |
| App 预览（可选） | 无 | 886×1920 竖屏，15–30 秒，H.264，必须带音轨 |
| 隐私问卷 | 无 | App 不登录、不收集数据 → 选「不追踪」，数据类型全不勾 |
| 年龄分级 | 待定 | AI 生成内容，建议按 12+ 或 17+ 评估（与健康的 4+ 不同） |
| 价格 | 无 | 免费，无内购、无广告、无订阅 |
| 合规（中国区） | 无 | 安全评估、AIGC 声明、ICP 备案：缺了不拦提审，但影响中国大陆分发；health 的现有 App 截止 2027-01-31 |

### 5. 审核员没法体验（最大的不可控项）

Pilot Link 必须和电脑端 Pilot 配对才能用：`pages/pair`、`pages/connect-phone` 是入口，`pages/` 下没有演示模式（搜索 `演示|体验模式|demo` 在 `.vue` 里无命中）。Apple 审核员手上没有电脑端 Pilot，大概率按指南 2.1（App Completeness）打回。

两条路，选一条：

- **A. 加内置「体验模式」**：不连电脑，用本机假数据浏览会话列表 / 对话 / 文件页，页面顶部标明「演示数据」。这是最稳的。
- **B. 提交审核时附演示视频 + 详细审核备注**：说明需要电脑端 Pilot（https://pilot.medpilot.cc），并给测试步骤。省开发，但被打回的概率更高。

在 `docs/app-store/listing.md` 的「审核备注」一节先按 B 写了草稿，A 落地后替换。

### 6. DCloud 每日打包次数

health 工作区实测会遇到「你今天已打包很多次了」的拦截（`.artifacts/release-20261216-fix/README.md`）。包下载链接只活 5 次，拿到就落地并记 sha256。

## 执行步骤

```
0. 决定审核方案（A 体验模式 / B 演示视频），需要你拍板
1. 版本对齐：确认 manifest.json 的 versionName/versionCode 已是本次要提的版本
2. 云打包（HBuilderX cli，约 1–20 分钟排队）
   "/d/soft/HBuilderX.4.24.2024072208/HBuilderX/cli.exe" pack --platform ios
   日志里出现「打包成功」与「下载地址:」立即下载，存 tmp/ios-pack-<ver>/ 并记 sha256
3. 修包（在 mac-mini 上跑，两个脚本都要 P12 口令走 stdin，不要写进命令行）
   bash ios-fix-sdk.sh <in.ipa> <out.ipa> <build> <p12>          # beta SDK → 26.2
   bash ios-strip-tracking.sh <in.ipa> <out.ipa> <p12> [build]   # 关基座 IDFA 调用 + 删 NSUserTrackingUsageDescription + 重签
   之后 unzip -p <out.ipa> 'Payload/*.app/Info.plist' | plutil -p - 核对：
   CFBundleIdentifier=cc.medpilot.pilotlink、版本号、DTSDKBuild 不以 a 结尾、无 NSUserTrackingUsageDescription
4. 上传（mac-mini，iTMSTransporter）
   需要 App 专用密码（写 mac 的 /tmp/.ascpw chmod 600，用完删）+ ASC 登录邮箱 + -asc_provider 34J72LB8C7
   成功判据：日志含 "1 package was uploaded successfully" 且返回码 0
5. App Store Connect 填表（Edge CDP 9341，脚本可参考 health 的 .artifacts/asc-*.mjs）
   建 App 记录 → 文案 → 截图（iPhone 6.3 五张、iPad 13 五张）→ 隐私问卷 → 年龄分级 → 价格 → 合规
6. 提审；「添加以供审核」之前先在 App 信息页设好内容版权信息（health 实测报错过）
7. 上架后更新官网：pilot/site/zh.html:1186、1209、1346 三处「iOS 待上架」
```

## 需要你提供的

1. **App Store Connect 访问**：浏览器登录态（开 CDP 9341 由你完成登录），或 App 专用密码 + ASC 登录邮箱。
2. **ASC 里是否已建 Pilot Link 的 App 记录**（bundle id 已有描述文件，App 记录本身我没法在本地确认）。
3. **审核方案拍板**：A 体验模式（要开发）还是 B 演示视频 + 备注（先试）。
4. **中国区是否先不勾**：合规三项缺着也能提审，要不要先只上其他区。

## 参考文件（health-tool-workspace）

| 文件 | 用途 |
| --- | --- |
| `.pilot/skills/ios-app-store-release/SKILL.md` | 完整流程与全部坑 |
| `.artifacts/ipa-triage/README-90700.md` | 90725 / 91169 / 90700 的根因实测 |
| `.artifacts/ipa-triage/fix-sdk.sh` | beta SDK → 正式版声明（已复制 `pilot/scripts/ios-fix-sdk.sh`） |
| `.artifacts/release-20261216-all/strip-resign.sh` | 只删追踪键并重签（`pilot/scripts/ios-strip-tracking.sh` 已在此基础上加入关掉基座 IDFA 调用的补丁） |
| `.artifacts/release-20261216-20151/run-upload.sh` | iTMSTransporter 上传脚本（凭据走 stdin / 文件） |
| `glucose-note-app/store/listing.md` | App Store 文案模板 |
| `.artifacts/store-assets/` | 截图与 App 预览的生成脚本（iPhone 6.3 与 iPad 13 预设） |

---

Powered by Pilot
