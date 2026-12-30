# Changelog

Every published version of Pilot Link, the phone side of Pilot. The version here is the resource
bundle version; the Android shell version it needs is written in each entry. Older history is in the
release history on the website (<https://pilot.medpilot.cc/>) and on the
[Releases page](https://github.com/yunjianmanbu/pilot-link/releases).

This file is maintained by hand: add a new entry at the top when a version ships. A release whose
notes exist only on the website is not a release anyone can find later.

Chinese version: [CHANGELOG.zh-CN.md](CHANGELOG.zh-CN.md)

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/).

## [1.5.11] - 2026-12-28

Resource pack 1.5.11 (shell 1.0.89 on Android / 1.5.7 on iOS, versionCode 213). When the phone joins a relay it now reports its own device details — phone model, system version and app version — so every connection in the relay console shows which phone it is and which build it runs. Connections work the same without this report; the console falls back to the browser user agent. Shell and APK unchanged on Android; a hot update is enough.

## [1.5.10] - 2026-12-27

Resource pack 1.5.10 (shell 1.0.89 on Android / 1.5.7 on iOS, versionCode 212). Fixes the computer switcher at the top left of the home page: computer names in the list are no longer blank, a computer that is not the current one keeps a tappable "Switch" entry even when it is already connected (connected is now only shown as a status badge on that row), and the list no longer overflows onto the "Manage / Add" buttons at the bottom of the sheet when several computers are paired or the font size is raised. Shell and APK unchanged on Android; a hot update is enough.

## [1.5.9] - 2026-12-27

Resource pack 1.5.9 (shell 1.0.89 on Android / 1.5.7 on iOS, versionCode 211). The phone app now keeps connections to several paired computers alive at the same time: switching just changes which one you are looking at instead of disconnecting and reconnecting, so the sessions of the computer you switch to show up right away, and a connected computer that is not the current one is marked "Connected" in the device list. A paired computer can also be renamed on the settings page: the name lives only on this phone, leaving it empty restores the name the computer reports, and reconnecting does not overwrite it. Shell and APK unchanged on Android; a hot update is enough.

## [1.5.8] - 2026-12-25

Resource pack 1.5.8 (shell 1.0.89 on Android / 1.5.5 on iOS, versionCode 210). New "Observer": open it from "More" on a session page to read a read-only brief of the task (by this session, this workspace or all sessions) and keep asking follow-up questions; it only reads and never changes any file. The computer side must be updated to a version that supports the observer. The packing manifest now declares the camera and recorder modules, which fixes the "Gallery module not added" error when picking images on iOS; the native Camera and Record modules are now actually bundled, so **iOS needs the new 1.5.7 (209) shell**. Android's manifest is fixed too (it takes effect with the next full APK); Android still updates by hot update this time.

## [1.5.7] - 2026-12-24

Resource pack 1.5.7 (shell 1.0.89 on Android / 1.5.5 on iOS, versionCode 209). Opening and refreshing sessions is faster: a session opens with just the current page, and earlier messages are loaded a page at a time by pulling down at the top; queue refresh, workspace catch-up, the resources page and the files page ask the computer for metadata only instead of the whole message history; the local session cache skips redundant reads and writes when its content has not changed. With the matching computer-side update, refreshing a session no longer fails on a frame exceeding the 1 MiB limit. Shell and APK unchanged on Android; a hot update is enough.

## [1.5.6] - 2026-12-24

Resource pack 1.5.6 (shell 1.0.89 on Android / 1.5.5 on iOS, versionCode 208). Queued follow-up messages on the phone can now carry images, uploaded files and project references: you can pick them while a task is still running, and they are sent with the queued message; editing a queued item lets you add or remove its images, files and references; a message with only references and no text can also be sent. The computer side needs the matching upgrade that accepts attachments on queued messages. Shell and APK unchanged on Android; a hot update is enough.

## [1.5.5] - 2026-12-22

Resource pack 1.5.5 (shell 1.0.89 on Android / 1.5.5 on iOS, versionCode 207). The phone app gets shared page-skeleton styles: the session history page and the all-tasks page now share one header, search box, notice bar and empty state, and empty states are centered cards that are easier to tell apart from no-search-result. The iOS shell is rebuilt as build 207: it no longer declares the tracking permission (NSUserTrackingUsageDescription), the DCloud base's launch-time advertising-identifier lookup is switched off (which fixes the crash on launch in TestFlight), and the iOS build now ships for iPhone only (UIDeviceFamily no longer lists iPad). Shell and APK unchanged on Android; a hot update is enough.

## [1.5.4] - 2026-12-22

Resource pack 1.5.4 (shell 1.0.89 on Android / 1.5.4 on iOS, versionCode 204). Fixes tasks created in the default "Pilot workspace" showing up on the phone as a separate workspace: the TASK-xxx folder a task uses is now grouped under its parent workspace, so the session list, workspace picker, scheduled tasks, evolution and learning-policy pickers no longer show one extra workspace per task. The computer side needs the matching upgrade that groups task sessions under the parent workspace. Shell and APK unchanged on Android; a hot update is enough.

## [1.5.3] - 2026-12-20

Resource pack 1.5.3 (shell 1.0.89 on Android / 1.5.3 on iOS, versionCode 203). Two new phone-side capabilities. **Restart the desktop client when it is idle**: on the Settings update card you can ask the computer to restart Pilot once no task is running; if a task is still running the phone tells you how many, and you can cancel the pending restart. **Super Pilot**: a dedicated page to check the health of the Pilot on the computer, send instructions, and run a one-tap rescue when Pilot is stuck or misbehaving, with a list of the blocking conditions it found. Shell and APK unchanged on Android; a hot update is enough.

## [1.5.2] - 2026-12-19

iOS shell 1.5.2 (versionCode 202). Fixes the iOS app crashing on launch: connecting to the Pilot service on a computer in the same local network requires a Local Network usage description, and the previous build lacked it, so the system terminated the app for a privacy violation. This build adds the local network description and drops the unused tracking permission request; the five declarations now match what the app actually does: camera (QR pairing, photos), microphone (voice to text), photo library read (pick an image to send), photo library add (save a shared poster), local network (same-network connection). Android shell and APK unchanged.

## [1.5.1] - 2026-12-16

Resource pack 1.5.1 (shell 1.0.89 / versionCode 201). Fixes unique-code pairing failing to connect: entering the 9-digit unique code and the rotating password on the phone threw because a UTF-8 encoder import was missing; with it restored the code pair join works again. Scanning a QR code no longer starts pairing on its own: the phone shows a preview first and waits for the user to tap "Start pairing", so it is not pulled away before the code is properly framed. Shell and APK unchanged; a hot update is enough.

## [1.5.0] - 2026-12-15

Resource pack 1.5.0 (shell 1.0.89 / versionCode 200). Remote Pilot management comes to the phone: **Settings → Remote Pilot management** lets you enroll other computers, connect or disconnect, toggle remote control, open an SSH terminal, rename or remove a remote computer, and see which Pilots may control this phone. Each online remote computer now has a "Running now" section listing the sessions active on it, each with a stop button. Batched plans handed to a remote computer keep their remote host and session and are marked as running remotely in the chat page. The computer side needs the matching upgrade that speaks the remote management protocol. Shell and APK unchanged; a hot update is enough.

## [1.4.10] - 2026-12-15

Resource pack 1.4.10 (shell 1.0.89 / versionCode 199). A second fix for the step-budget auto-extend notice still popping up on the phone while a task runs: 1.4.9 only ignored it when the computer sent the flag, but older computers do not send it, so the phone kept showing it. The phone now also blocks it by message text, so the step-extension notice never appears on the phone with old or new computers. Shell and APK unchanged; a hot update is enough.

## [1.4.9] - 2026-12-15

Resource pack 1.4.9 (shell 1.0.89 / versionCode 198). The "step budget auto-extended" progress notice shown while a task runs is no longer pushed to the phone. Notices that only matter on the computer now carry a desktop-only flag; the phone ignores them, so no toast and no message entry appears. The task itself keeps running on the computer and the phone is still notified when it finishes. The computer still shows the notice. Shell and APK unchanged; a hot update is enough.

## [1.4.8] - 2026-12-14

Resource pack 1.4.8 (shell 1.0.89 / versionCode 197). Remote connect now works with a **unique code**: enter the 9-digit code shown on the computer plus the 6-character password that rotates every 5 minutes, and the phone connects without scanning a QR code or confirming on the computer. Scanning and "connect another phone" are unchanged.

## [1.4.6] - 2026-12-14

Resource bundle 1.4.6 (shell 1.0.89 / versionCode 195). Continues the fix for "it says no text was recognised in this recording": 1.4.5 only handled an unreadable recording file, but the sample rate, channel count and bit depth from the platform are equally out of control — `format: 'PCM'` returns 44.1kHz stereo WAV on some shells, and bare PCM may be 8kHz, while FunASR only decodes 16k/16bit/mono. One wrong parameter makes it return empty text without any error. The recording is now normalised before upload (container stripped, channels downmixed, linear resampling to 16000). When no text comes back the message now carries the real shape of the recording (for example `· wav 44100Hz 2ch 16bit`), so the next look does not have to guess between capture and upstream. The input box and send button are taller together at 96rpx (was 80rpx), driven by one shared height variable. The shell and APK are unchanged — a hot update is enough.

## [1.4.5] - 2026-12-14

Resource bundle 1.4.5 (shell 1.0.89 / versionCode 194). Fixes "I held the button, released, and nothing appeared in the input box": the recording file is now always sent as a whole (before, it was only sent when not a single frame had arrived, so one received frame was enough to skip it), reading it tries several path forms plus a plus.io fallback, and an mp3/aac file now says the format is unsupported instead of posing as "nothing was recorded". When the desktop FunASR service is down you see its own error rather than a hint about the microphone. The input row is also a fixed height now with long prompts scrolling inside it, the voice button sits inside the right edge of the box at the same height, and both pressing and recording give scale and breathing feedback. The shell and APK are unchanged — a hot update is enough.

## [1.4.4] - 2026-12-14

Resource bundle 1.4.4 (shell 1.0.89 / versionCode 193). Voice input is now a mode switch instead of two taps: the button at the left of the input row turns the text box into "hold to speak". Hold, speak, release, and the recognised text lands in the input box with the keyboard mode restored, ready to edit or send. Sliding your finger away or a too-short hold cancels instead of transcribing, so a stray touch cannot invent a sentence, and the button shows "recognising…" so a second record cannot start. The button still stays hidden when the desktop has no ASR plugin, no permission, or is offline. The shell and APK are unchanged — a hot update is enough.

## [1.4.3] - 2026-12-12

Resource bundle 1.4.3 (shell 1.0.89 / versionCode 192). The chat page only sticks to the bottom when you open a session: if you scroll up to read history, streaming output, coming back to the app and loading earlier messages no longer drag you back down. Auto-follow resumes when you scroll to the very bottom yourself or tap the jump-to-latest control. The shell and APK are unchanged — a hot update is enough.

## [1.4.2] - 2026-12-12

Resource bundle 1.4.2 (shell 1.0.89 / versionCode 191). The "clear finished" action moved from the bottom of the session list to a button on the right of the top summary bar, and it now clears only the "done, not viewed" badge: one confirmation and those sessions stop being flagged as finished-unviewed, while every task record, message and checkpoint stays where it was, ready to open. Failed-task badges are kept on purpose — someone still has to deal with those. To actually delete records, long-press a row and use Delete. The shell and APK are unchanged — a hot update is enough.

## [1.4.1] - 2026-12-12

Resource bundle 1.4.1 (shell 1.0.89 / versionCode 190). The session list can now clear its finished sessions in one go: when any session is done, a "Clear N finished tasks" bar appears at the bottom, and one confirmation removes the whole batch instead of long-pressing each row. The desktop re-checks every session right before deleting, so a task that is running, queued or paused is never removed by mistake; the toast reports how many were cleared and how many were kept. One pass is capped at 200 sessions, the rest stay for the next tap. The shell and APK are unchanged — a hot update is enough.

## [1.3.8] - 2026-12-07

Resource bundle 1.3.8 (shell 1.0.88 / versionCode 187). Closes the two paths 1.3.7 missed, so a workspace no longer falls back to its English folder name inside the app. First, the session cache version was not bumped together with the new fields: the old cache had no path-to-name map but was still treated as valid, so the first cold start (or an offline start) after upgrading showed `patient-intake` again — the old cache is now discarded and fetched fresh. Second, the "reference project" picker only trusted the `name` the desktop returned and otherwise took the last path segment; it now asks the same name map first. The `workspaceName` carried by a session is also recorded in that map, so directories the desktop workspace list has not listed yet (a freshly used app workspace, for example) show the Chinese name too. The shell and APK are unchanged — a hot update is enough.

## [1.3.7] - 2026-12-07

Resource bundle 1.3.7 (shell 1.0.88 / versionCode 186). Workspace names in the app now use the name shown in the desktop sidebar: a workspace called "患者登记" on the computer was displayed as the English folder name `patient-intake` on the phone, which read like a different project. The session list group titles, the chat subtitle, the "new in <name>" prompt, the record page title, the module self-check subtitle and the scheduled-task group labels all take the desktop `workspaceName` first (the computer already sends it in `sessions.list` / `getSession`) and only fall back to the folder name when it is missing. A cold start without a connection now also restores the path-to-name map from the session cache, so the first screen no longer shows an English name and then switches to the Chinese one. The shell and APK are unchanged — a hot update is enough.

## [1.3.6] - 2026-12-06

Resource bundle 1.3.6 (shell 1.0.88 / versionCode 185). Mini app forms on the phone now support image fields: you can take a photo or pick one while filling in a form, see a thumbnail, clear it, and the image travels with the record in a single submit, where the computer recognises it with the current session model and fills in the structured result. Previously an image field declared in the desktop `app.json` was skipped entirely on the phone, so "scan a report" never showed an entry point there; the field-type whitelist now accepts image and sends the whole data URL uncropped and untruncated. The shell and APK are unchanged — a hot update is enough.

## [1.2.7] - 2026-12-03

Resource bundle 1.2.7 (shell 1.0.87 / versionCode 176). "Business apps" is renamed back to "apps", and every card on the apps page now shows its type: a mini app renders its native page from `app.json`, while a web app ships its own HTML and opens on the computer in a browser or in the client's built-in browser. Tapping a web app on the phone no longer lands on a blank page — it tells you to open it on the computer. When an older desktop build sends no type field, the app is treated as a mini app, exactly as before. The shell and APK are unchanged — a hot update is enough.

## [1.2.6] - 2026-12-03

Resource bundle 1.2.6 (shell 1.0.87 / versionCode 175). The home top bar keeps only the light/dark theme switch; settings, favourites, business apps, evolution, new project and new task move into the "+" panel at the bottom right, and the back key closes that panel before leaving the page. The "mini apps" entry is renamed to "business apps". The shell and APK are unchanged — a hot update is enough.

## [1.2.5] - 2026-12-03

Resource bundle 1.2.5 (shell 1.0.87 / versionCode 174). The session top bar gains a "mini apps" entry. When the desktop has a plugin enabled that ships an `app.json`, the phone shows a card for it, and opening the card renders a generic page: the page definition stays on the desktop and the phone only draws native components from it (a row of metrics, a list of records, forms with five field types), loading no remote web page. Data goes through the encrypted channel to the plugin's `apps.list` / `apps.get` / `apps.call`, so permissions, quotas and storage are still decided on the desktop, and the phone understands no business field of its own. The built-in ledger plugin works as is: open a card, top it up, record a purchase that deducts automatically, and read the statement. The shell and APK are unchanged — a hot update is enough.

## [1.2.4] - 2026-12-02

Resource bundle 1.2.4 (shell 1.0.87 / versionCode 173). A Markdown code block tagged mermaid in a conversation is now drawn as a flowchart on the phone: laid out locally, with no third-party library and no remote script, splitting the source's `flowchart` / `graph` declaration into layers of boxes while keeping line breaks and bold text inside them. Other diagram kinds (sequence, class, gantt and the rest) are never half-drawn — they fall back to the source with one line saying why. The shell and APK are unchanged — a hot update is enough.

## [1.2.3] - 2026-12-01

Resource bundle 1.2.3 (shell 1.0.87 / versionCode 172). The files page gains a "favorites" tab: whatever you starred while previewing a file on the desktop can be listed and previewed on the phone. Favorites are kept across sessions and workspaces, so they do not disappear depending on which project is open. When the workspace holding a favorite is not open on the desktop, the list says how many are waiting there and that the project has to be opened first. The shell and APK are unchanged — a hot update is enough.

## [1.2.2] - 2026-11-30

Resource bundle 1.2.2 (shell 1.0.87 / versionCode 171). The tab row at the top of the evolution page is now a fixed four-per-row grid that wraps: the seven tabs are equal width, four on the first row and the remaining three on a second row at the same column width, aligned left. Nothing scrolls sideways any more and the paging dots are gone, so all seven tabs are visible at once. Previously the four-column grid wrapped to 4 + 3 with the second row a different width, which looked like a tab was missing; a sideways-scrolling two-screen variant came in between, but having to swipe to discover the rest is worse than simply showing the second row. The shell and APK are unchanged — a hot update is enough.

## [1.2.1] - 2026-11-30

Resource bundle 1.2.1 (shell 1.0.87 / versionCode 170). This finishes the job 1.2.0 only half did: the interface no longer showed the evolution entry, but the twenty-odd action RPCs behind it (the evolution panels, reflection, module self-check and learning groups) were still sent to a production-build computer and came back as "unsupported operation", which reads like the phone is broken. They are now turned away at the phone end and reported as "this computer runs the production build, which has no self-evolution", the reflection panel closes on that instead of showing a read failure, and a settings change pushed by the desktop no longer pulls a reflection report. A computer on the dev build behaves exactly as before. The shell and APK are unchanged — a hot update is enough.

## [1.2.0] - 2026-11-29

Resource bundle 1.2.0 (shell 1.0.87 / versionCode 169). On a computer running the production build the evolution entry, the Notifications section in Settings and the six evolution notifications all disappear from the phone: the production build reports the evolution capability as unavailable, so the interface never renders what it cannot read and those events are no longer delivered. A computer on the dev build behaves exactly as before. The line in the desktop 1.5.3 entry about the phone hiding these entries and notifications ships with this bundle. The shell and APK are unchanged — a hot update is enough.

## [1.1.7] - 2026-11-22

Resource bundle 1.1.7 (shell 1.0.87 / versionCode 139). The silent update check now runs at most every 30 minutes instead of every 6 hours (15 minutes after a check that found an uninstalled update). During the 1.1.4 → 1.1.6 chain the phone had just confirmed "already up to date" at 23:35, so a repaired bundle published five minutes later could not be seen until the next morning. The manifest is about 1.2KB, so a 30-minute window costs nothing. Features are identical to 1.1.6.

## [1.1.6] - 2026-11-21

Resource bundle 1.1.6 (shell 1.0.87 / versionCode 139). Fixes the update check that kept this release from reaching phones. After 1.1.4 the updater recorded a check timestamp **before** asking the server and then suppressed all silent checks for 6 hours, so a repaired bundle published a few minutes later was invisible to the phone: restarting the app did not help. Now the timestamp is written only after a successful check, a failed request does not arm the throttle at all, and a check that found an uninstalled update is throttled for 1 hour instead of 6 — a fix published right after a bad build arrives on the phone by itself. Nothing else changed; features are the same as 1.1.5.

## [1.1.5] - 2026-11-21

Resource bundle 1.1.5 (shell 1.0.87 / versionCode 139). 1.1.4 shipped with two real code defects, not a packaging accident: `isWebLink` still called `new URL()` (the App logic layer is V8 / JSCore and has no `URL` global, so every link was rejected with "Only web links can be opened"), and the links / memory pages were still gated behind `v-if="ready"` with no cache fallback (a blank page whenever `onLoad` threw or the PC was offline). This version replaced that parsing with a regex + `hostOf`, removed the `ready` gate, added the phone-side `session-memory-cache` and link extraction from cached session text, and split the five session resources into their own pages. The bundle was then verified by unpacking it and asserting those symbols are present.

## [1.1.4] - 2026-11-21

Resource bundle 1.1.4 (shell 1.0.87 / versionCode 139). URLs in a session body are now tappable:
links in your own messages and in system notices render as their own tappable text, opening the
in-app preview and falling back to the system browser only when that preview is unavailable, with a
long press offering preview / open in browser / copy. Link detection no longer depends on the `URL`
global, which the app logic layer does not have and which used to drop every link, and Chinese text
butted up against a URL no longer swallows the trailing sentence into the link. The file, knowledge,
links, tools and memory shortcuts on a session row got a background that matches the card instead of
blending into it, and the links and memory pages are no longer blank: links fall back to being
extracted from the session text cached on the phone when the desktop is offline, and the memory page
lists the whole project memory with an explanation when a task has not used memory yet.

## [1.1.3] - 2026-11-21

Resource bundle 1.1.3 (shell 1.0.87 / versionCode 139). Each of the five shortcuts on a session row
now opens its own page, so files, knowledge, links, tools and memory no longer share one tabbed
resource page; links preview inside the app WebView with a title bar and back button; and all five
chips share one style, so memory is no longer the only one in the accent colour.

## [1.1.2] - 2026-11-21

Resource bundle 1.1.2 (shell 1.0.87 / versionCode 139). The session resources page gained a memory
category listing what a task has written to memory.

## [1.1.1] - 2026-11-21

Resource bundle 1.1.1 (shell 1.0.87). Session cards gain "Links" and "Tools" next to "Files" and
"Knowledge"; both open the session resources view. Links can be copied or handed to the system
browser, and every tool carries its source (built-in / MCP / authored), its risk (read-only / writes
files / runs commands / takes control) and whether it is enabled. When the desktop is offline, links
are extracted from the session text cached on the phone, and the tools list says a connection is
needed instead of showing an empty list. From desktop 0.1.83 on, the desktop gathers both entries
itself. Everything else matches 1.1.0.

## [1.1.0] - 2026-11-20

Resource bundle 1.1.0 (shell 1.0.87 / versionCode 139). Scheduled-task cards give their content a
full row and put the time below the buttons.

## [1.0.99] - 2026-11-19

Resource bundle 1.0.99 (shell 1.0.87 / versionCode 139).

- The running, queued, paused and unread badges on a session row no longer overlap: one running and
  two queued sessions show all three states without hiding each other
- A queue summary bar at the top of the list switches to the "In progress" filter in one tap
- Every session row gains "Files" and "Knowledge" shortcuts that do not leave the current session
- The web build can be installed to the home screen, with fallbacks for download and sharing inside
  the browser
