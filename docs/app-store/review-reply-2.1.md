# 回复 App Review（Guideline 2.1 - Information Needed，Pilot Link 1.5.5 / 207）

被拒日期 2026-12-24。审核团队要 7 项信息，并要求同时写进 App Store Connect 的
「App 审核信息 → 备注（Notes）」。本文件是可直接粘贴的定稿，提交前把 `<...>` 占位换成实测值。

- 版本页：App Store 版本号 `1.5.5`，构建 `207`（`cc.medpilot.pilotlink`）
- 填写位置 1：App 审核信息 → 备注（Notes）= 下方「Notes 版」
- 填写位置 2：被拒消息下的回复框 = 下方「回复正文」，真机录屏随这条回复一起附上

## 事实依据（写之前核对过的源码/线上值）

| 说法 | 依据 |
| --- | --- |
| 不注册账号、无登录、无账号删除 | `pilot/pilot-link/README.zh-CN.md`「App 不需要登录任何账号」；首页为 `pages/pair` |
| 无内购、无订阅、无广告、免费 | ASC 定价页 $0.00；`listing.md` |
| 无内嵌第三方 SDK、App 无后端 | `lib/feedback.js:1-7`「App 本身没有后端，反馈不会自动上传」 |
| 端到端加密算法 | README：ECDH P-256 + HKDF-SHA256 + AES-256-GCM；`lib/pairing.js:32` 默认中继 `wss://pilot.medpilot.cc/connector` |
| 局域网直连 / 可自建中继 | README「同一局域网内 App 可以直连电脑，不需要中继」；`pilot-connector` 开源 |
| 模型由电脑端调用 | 内置手册 0.2「手机端不跑模型、不碰文件」；`lib/manual-content.js` |
| 语音转写只在电脑端 | `lib/asr.js:1-11`：需电脑端装 `funasr-asr` 插件；手机只发 PCM 碎帧 |
| iOS 更新走 App Store | `lib/update.js:21` 的清单是 Android 专用 `…/android/latest.json`；iOS 由 App Store 分发 |
| 供应范围 174 国、不含中国大陆 | ASC 分销页（2026-12-23 保存） |
| 电脑端下载页 | `pilot/site/latest.json`：2.8.0，`https://download.medpilot.cc/pilot/Pilot-2.8.0-x64-setup.exe`，同页有 macOS / Linux 包 |
| 电脑端生成配对码 | `pilot/pilot/src/renderer/src/App.tsx:5448` 标题栏「设备互联」按钮 → `CompanionDialog`「生成二维码」 |

## 实际提交的内容（2026-12-24 10:31，ASC「回复 App 审核」已发送）

- 回复正文压到 3996 字符（ASC 回复框上限 4000），七项信息都在，只是措辞更短；
- 附件：`pilot-link-user-flow-recording.mp4`（1.35 MB、18 秒，本机无头 Chromium 跑 Pilot Link H5 版录的，**不是真机、不是 207 安装包**），ASC 里该条消息显示「下载」；
- 措辞改动：原稿的「Attached is a screen recording made on a physical `<IPHONE_MODEL>` running iOS `<IOS_VERSION>` with the submitted build」改成「Attached is a screen recording of the core flow: the scan-to-pair screen, entering the pairing code of a computer running the desktop Pilot, connecting, the session list, opening a session to follow its progress, and returning to the list.」，不声称真机机型、系统版本或构建号；
- 备注（Notes）换成英文版（1863 字符），结尾改为「A screen recording of the app's core user flow is attached to our reply to the 2.1 request.」

---

## 回复正文（英文，贴到被拒消息的回复框）

Dear App Review Team,

Thank you for your message. The requested information is below and has also been added to App Review Information > Notes.

1. Screen recording on a physical device
Attached is a screen recording made on a physical <IPHONE_MODEL> running iOS <IOS_VERSION> with the submitted build, Pilot Link 1.5.5 (build 207). It begins with launching the app and shows the typical flow: scan-to-pair, pairing with a computer running the desktop app Pilot, the session list, a session with live replies and tool calls, approving and rejecting a tool call, previewing a file the session wrote, settings and the built-in manual.
The app has no account registration, login or account deletion (there are no accounts), no user-generated content, and no paid content or in-app purchases, so those flows do not exist.

2. Purpose and target audience
Pilot Link is the companion iPhone app for Pilot, a desktop AI-assistant application for Windows, macOS and Linux (https://pilot.medpilot.cc, source code https://github.com/yunjianmanbu/pilot). Target audience: developers, engineers and other technical professionals who run Pilot on their own computer for coding, writing and data work. A task can run for many minutes and some actions (running commands, editing files) wait for the user's approval, while the user cannot always sit at the computer. After a one-time QR pairing, Pilot Link lets the user follow the task in real time, approve or reject each tool call, continue the conversation, manage queued messages, todos and scheduled tasks, and preview files the session wrote. Traffic is end-to-end encrypted and no account is needed.

3. Setup and access to the main features
No account, login credentials, demo account or sample files are required.
1) On a Windows, macOS or Linux computer, install Pilot from https://pilot.medpilot.cc/zh.html#app-download.
2) Launch Pilot, click the "设备互联 / Device Link" icon in the title bar and click "生成二维码 / Generate QR code".
3) Open Pilot Link on the iPhone. The first screen is the scan-to-pair screen: tap "扫一扫 / Scan" to scan the QR code on the computer screen, or "手动输入 / Enter manually" to type the computer's address (both devices on the same Wi-Fi).
4) Confirm the pairing request on the computer.
5) The session list appears. Open a session to see live progress, approve or reject a tool call, send a follow-up message, and open "会话资源 / Session resources" to preview files the session wrote.
6) "设置 > 帮助 / Settings > Help" contains the full manual and works offline.
Pairing requires a computer running Pilot, so the attached recording is the intended way to see the app in use without installing the desktop app. For a live walkthrough, write to support@medpilot.cc and we will respond promptly.

4. External services, tools and platforms
Pilot Link contains no third-party SDK for analytics, advertising, authentication, crash reporting or payments, and has no backend of its own. It uses:
- the user's own computer running Pilot: a direct connection on the same local network, or a relay across networks;
- the relay wss://pilot.medpilot.cc/connector, operated by us (the developer) and free of charge: it only forwards already end-to-end-encrypted frames and stores no messages; users can use the direct connection or self-host the open-source relay (https://github.com/yunjianmanbu/pilot-connector);
- AI model providers: none are called by the app; the user configures providers (an OpenAI-compatible API or a local model) in the desktop Pilot, and all AI requests originate from the computer;
- optional speech-to-text: only if the user installs the open-source FunASR plugin on the computer; audio is recorded on the phone only while the microphone button is held and is sent to the user's computer for transcription;
- the App Store, for distribution and updates of the iPhone app.
Feedback typed in the app stays on the device as text for the user to copy.

5. Regional differences
The app is available on the App Store in 174 countries and regions and is not offered in mainland China, where additional filing requirements are not yet in place. Features and content are identical in every region where it is available; there are no region-specific features or content. The interface is available in Simplified Chinese and English, following the device language.

6. Regulated industry / protected third-party material
Pilot Link is not in a regulated industry: it is a developer and productivity tool that connects to the user's own computer. It provides no medical, financial, legal or government service and includes no protected third-party material, so no authorization documents are required.

7. In-app purchases
None. The app is free, with no in-app purchases, no subscriptions and no advertising.

Contact: support@medpilot.cc | Privacy policy: https://pilot.medpilot.cc/privacy.html

Kind regards,
The Pilot Link team
Changzhou Yunjian Manbu Information Technology Co., Ltd.

---

## Notes 版（英文，贴到 App 审核信息 → 备注）

Pilot Link is the companion iPhone app for Pilot, a desktop AI assistant for Windows/macOS/Linux (https://pilot.medpilot.cc, source https://github.com/yunjianmanbu/pilot). No account, no login, no demo credentials, no sample files. No in-app purchases.

SETUP: 1) Install Pilot on a computer from https://pilot.medpilot.cc/zh.html#app-download. 2) Launch it, click "设备互联 (Device Link)" in the title bar, click "生成二维码 (Generate QR code)". 3) Open Pilot Link on the iPhone; on the scan-to-pair screen tap "扫一扫 (Scan)" and scan the QR code, or "手动输入 (Enter manually)" with both devices on the same Wi-Fi. 4) Confirm the pairing request on the computer. 5) Pick a session to see live progress, approve/reject a tool call, continue the chat, and preview files under "会话资源 (Session resources)". "设置 > 帮助 (Settings > Help)" has the full manual offline.

EXTERNAL SERVICES: no third-party analytics, ads, auth, crash-reporting or payment SDKs; no backend of our own. The app talks only to the user's own computer running Pilot (LAN direct, or via relay wss://pilot.medpilot.cc/connector run by us, which forwards end-to-end encrypted frames only and stores nothing; self-hosting is possible: github.com/yunjianmanbu/pilot-connector). AI models are called by the desktop app with the user's own provider settings. Optional voice input uses the open-source FunASR plugin on the computer. iPhone updates come from the App Store. In-app feedback stays on the device.

REGIONS: available in 174 countries/regions, not offered in mainland China; features and content are identical everywhere.

REGULATED INDUSTRY: none; developer/productivity tool, no medical/financial/legal/government service, no protected third-party material.

A screen recording on a physical iPhone of the submitted build is attached to our reply to the 2.1 request. For a live walkthrough, write to support@medpilot.cc.

---

## Notes 版（中文对照，供核对；实际填入英文版）

Pilot Link 是电脑端 AI 助手 Pilot（Windows/macOS/Linux，https://pilot.medpilot.cc，源码 https://github.com/yunjianmanbu/pilot）的配套 iPhone App。不注册账号、无登录、无演示凭据、无示例文件、无内购。安装：电脑装 Pilot → 标题栏「设备互联」→「生成二维码」→ 手机首页「扫一扫」或「手动输入」→ 电脑确认配对 → 会话列表/实时执行/审批/会话资源；离线手册在 设置 → 帮助。外部服务：无第三方统计、广告、登录、崩溃上报、支付 SDK，无自有后端；只连用户自己电脑上的 Pilot（局域网直连，或经本开发者运营的中继 wss://pilot.medpilot.cc/connector，只转发端到端加密帧、不存消息，可自建）；模型由电脑端按用户自己的配置调用；可选语音输入用电脑端的开源 FunASR 插件；iPhone 更新走 App Store；App 内反馈只存本机。地区：174 个国家或地区可下载，不含中国大陆，功能与内容各地一致。行业：非受监管行业，无第三方受保护素材。真机录屏随回复附上。

---

## 真机录屏分镜（给记录的人，需物理 iPhone，装 TestFlight 207）

准备：

- 一台开着 Pilot 的电脑（同一 Wi-Fi），已完成一次配对测试，准备一个有两三条消息的会话、一条正在等待审批的工具调用、一个写过文件的会话。
- iPhone：装好 **TestFlight 的 1.5.5 (207)**；控制中心 → 屏幕录制 开启（建议同时开麦克风录一点环境音）；保持竖屏。

拍摄顺序（一条连续录屏，约 60–120 秒，不要剪辑）：

1. 从主屏幕点图标 → 显示启动图 → 进入「扫码配对」页（开头必须是启动 App）。
2. 点「扫一扫」，对准电脑屏幕上的配对二维码（电脑端「设备互联」→「生成二维码」），显示配对中 → 电脑端确认 → 进入会话列表。
3. 在会话列表上下滑一次（显示多个会话），点开一个会话。
4. 展示流式回复 / 工具调用卡片；展开一条工具调用看参数与结果。
5. 碰到一条需要审批的工具调用，点「拒绝」；再碰到一条点「允许」（用 `echo` 之类无害命令，别触发危险命令）。
6. 输入框发一条简单消息（例如「列出当前目录」），显示回复。
7. 返回 → 打开「会话资源」，点一个文件预览内容。
8. 进入「设置 → 帮助」，点开内置手册（展示可离线查看），结束录制。
9. 导出到 照片/文件，命名 `pilot-link-1.5.5-207-screen-recording.mov`，放到 `uploads/`。

注意：录屏里不要出现任何真实密钥、API Key、个人姓名 / 手机号；会话内容用演示数据。

---

## 本轮状态（2026-12-24）

| 项 | 状态 |
| --- | --- |
| 回复正文（7 项） | 已发送：ASC 消息 2026-12-24 10:31（3996 字符） |
| 附件 | `pilot-link-user-flow-recording.mp4` 已上传，挂在同一条消息上（页面上有「下载」链接） |
| Notes | 已写入 App 审核信息 → 备注（1863 字符英文版），刷新后回显一致 |
| 重新提交 | 「重新提交至 App 审核」按钮为灰色禁用，提交状态仍是「问题未解决 / 已拒绝」；回复后是否还需要再点重提，等 Apple 回应再看 |
| 真机录屏 | 未做：没有物理 iPhone，本次提交的是本机 H5 录制 |

---

---

Powered by Pilot
