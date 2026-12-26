# Pilot Link

**English** | [中文](README.zh-CN.md)

[![CI](https://github.com/yunjianmanbu/pilot-link/actions/workflows/ci.yml/badge.svg)](https://github.com/yunjianmanbu/pilot-link/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/yunjianmanbu/pilot-link?color=blue)](https://github.com/yunjianmanbu/pilot-link/releases)
[![Discussions](https://img.shields.io/badge/discussions-open-2ea44f.svg)](https://github.com/yunjianmanbu/pilot/discussions)

**Website & installers:** <https://pilot.medpilot.cc/#app-download> — screenshots, demo video and every download.

**Changelog:** [CHANGELOG.md](CHANGELOG.md) — what changed in each release, newest first.

Pilot Link is the phone side of [Pilot](https://github.com/yunjianmanbu/pilot): an Android app
(uni-app; the same sources also build for H5) that connects to Pilot running on your computer, so you
can drive the agent from your phone — read sessions, continue conversations, approve tool calls,
manage the queue and scheduled work, and preview the files a session wrote.

It is not a reskin of any chat console: the data layer implements Pilot's relay protocol and session
model directly, while the UI keeps uni-app's interaction structure.

![Pilot Link in motion: pair by QR, watch the run live, approve by risk level, read the files](docs/social/en/demo.gif)

![Pair once: four steps, no account](docs/diagrams/en/pairing.png)

| Pair with a QR code | Session list and resume | Live run with inline approvals |
| --- | --- | --- |
| ![Pairing](docs/screenshots/en/pair.jpg) | ![Sessions](docs/screenshots/en/sessions.jpg) | ![Live run](docs/screenshots/en/chat.jpg) |

| Knowledge base and memory | Files a session wrote | Execution mode and settings |
| --- | --- | --- |
| ![Knowledge](docs/screenshots/en/knowledge.jpg) | ![Files](docs/screenshots/en/files.jpg) | ![Settings](docs/screenshots/en/settings.jpg) |

| Install, update and release notes | Feedback and diagnostics | Self-check | Manual |
| --- | --- | --- | --- |
| ![Update](docs/screenshots/en/update.jpg) | ![Feedback](docs/screenshots/en/feedback.jpg) | ![Self-check](docs/screenshots/en/self-check.jpg) | ![Manual](docs/screenshots/en/manual.jpg) |

All screenshots are captured from the H5 build of these same sources, with an English UI. Session
screens show a real paired desktop; the memory-evolution log only exists in the Chinese build today
and is shown in [`README.zh-CN.md`](README.zh-CN.md).

**Cross-network use needs a relay.** The project runs one shared relay for trying it out —
`wss://pilot.medpilot.cc/connector` — which forwards end-to-end encrypted frames only, but has
capped capacity and **no stability guarantee**. For long-term use, deploy the connector yourself:
<https://github.com/yunjianmanbu/pilot-connector>. On the same LAN the app can connect directly.

> **Authorized devices only.** Use Pilot Link on computers you own or are explicitly allowed to control.
> Covert monitoring of another person's screen, notifications, SMS or location is out of scope;
> prohibited uses, the `[ABUSE]` reporting channel and the operator checklist are in
> [`RESPONSIBLE_USE.md`](../community/RESPONSIBLE_USE.md).

## Features

- Pair with the desktop Pilot by scanning a QR code; pairing data and end-to-end keys stay on the
  phone and reconnect automatically after a restart;
- Session list, full history and workspace view, streaming text and reasoning as the run happens;
- Execution trace (reasoning / tool call / tool result) inline in the conversation, collapsed by
  default and expandable per item;
- Per-session execution mode (all auto / read-only auto / approve each call), tool approval, always
  allow, deny, pause, resume and stop;
- Queued messages and todos: edit, delete, convert to todo, send one or all; todos can be turned into
  scheduled jobs (once / interval / daily) and back;
- Send images (up to 3, compressed on the phone as data URLs) and reference other workspaces (up to 8:
  only the workspace path is sent, the desktop validates it and exposes it read-only);
- Create, rename and fork sessions; list and preview the files a session wrote;
- Pick any existing folder under the desktop's allowed roots as the workspace, or create a subfolder
  where you are browsing — the phone only submits a relative path, browsing, validation and creation
  all happen on the desktop;
- Session knowledge base: every instruction and reply paired on one page, rendered as Markdown, with
  search and jump-back to the original message; the list is cached locally so it still works when the
  desktop is offline;
- Four quick entries per task card (files / knowledge / links / tools) all land on one “session
  resources” page you can switch between: links are the http(s) URLs that appeared in that task and can
  be copied or handed to the system browser; the tool list comes from the desktop's live settings
  (built-in / MCP / self-written) with risk and enablement; knowledge pairs “your instruction → Pilot
  reply”; files are what this session added or changed. Knowledge and files each also open their full
  page (search, workspace browsing). With the desktop offline, links fall back to what this phone
  cached, knowledge reads the local cache, and tools and files say plainly that a connection is needed
  instead of showing an empty list as success;
- Keep several paired computers and switch between them; a paired phone can show a one-time
  hand-over QR code so a second phone connects to the same computer;
- Dark / light / follow-system themes, ten low-saturation accent colours, three contrast and
  saturation levels and three font sizes;
- In-app update check: HTTPS manifest, SHA-256 verification, install after confirmation;
- A complete offline user manual under Settings → Help.

Messages between phone and desktop are end-to-end encrypted (ECDH P-256 + HKDF-SHA256 +
AES-256-GCM); the relay only forwards ciphertext. The app needs no account of any kind.

## Protocol

![One app, three jobs](docs/diagrams/en/surfaces.png)

The phone talks to the desktop over the connector or a direct LAN connection, protocol version 2:

1. The phone sends `relay.hello` (role `phone`); payload frames are wrapped in
   `{ type: 'relay.frame', data }`.
2. An encrypted session runs `hello` → `hello.challenge` → `hello.proof` (HMAC-SHA256) → `welcome`.
3. Business methods use Pilot's `device.info`, `sessions.*`, `chat.*`, `todos.*`, `queue.*`,
   `schedules.*`, `approval.*`, `files.*` and friends. `chat.send` may carry `images` (data URLs, at
   most 3) and `references` (workspace-relative paths, at most 8); the desktop re-checks size, count
   and paths.
4. Run events use `run.started`, `message.delta`, `reasoning.delta`, `tool.call`, `tool.result`,
   `tool.approval_required`, `run.completed`, `queue.changed`, `todos.changed` and so on.

The older `hello.legacy` handshake still works for pairings created before an upgrade.

### File preview

Pilot only previews text inside the workspace, so:

- The session "files" entry calls `files.session` to list the files that session successfully wrote
  (`write_file` / `apply_patch`);
- Opening a file calls `files.read({ workspacePath, file })`; text and Markdown render directly;
- Images (≤ 12 MB) and text preview in place; video, audio, Office and PDF files are downloaded in
  chunks to the app's private directory (`_doc/pilot-files/`) and handed to a system app, 100 MB per
  file;
- The desktop validates every path against the workspace realpath, so the phone cannot read anything
  outside it.

### Download cache

Files you opened stay on the phone for a few days (`lib/file-cache.js`):

- The first open downloads the file and records the last-viewed time in `pilot-app.file-cache.v1`;
- The retention period defaults to 7 days and is configurable under **Settings → Features → File
  cache** (1 / 3 / 7 / 14 / 30 / 90 days, stored in `pilot-app.file-cache-days.v1`, clamped to 1–365);
- Reopening within the period uses the local file (no relay traffic) and restarts the timer;
- Expired entries are swept on launch (`onLaunch` in `App.vue`) and before every open; lowering the
  period sweeps immediately;
- The index key is "workspace + path inside the workspace" and the on-disk name carries a path hash,
  so same-named files in different directories do not collide;
- A missing local file, or a changed size on the desktop, counts as a miss and re-downloads; the
  in-page "download again" button forces a refresh.

## Layout

```text
App.vue                 app entry, theme variables
main.js                 Vue 3 entry
manifest.json           uni-app config (app id, package name, icons, permissions)
pages.json              page routes
index.html              H5 template (PWA install metadata)
pwa/
  manifest.webmanifest  H5/PWA app manifest (name, icons, display)
  sw.js                 Service Worker: network-first shell, cache-first static assets
lib/
  bytes.js              base64url / UTF-8 / randomness
  e2e.js                end-to-end crypto compatible with pilot/pilot src/main/companion/crypto.ts
  pairing.js            pairing payload parsing
  storage.js            multiple computers, theme, per-device caches
  client.js             WebSocket connector client (heartbeat, reconnect, sequence, encryption)
  files.js              file type detection, chunked read, local persistence
  platform.js           native-runtime / browser detection (gates background keep-alive, file cache)
  file-cache.js         download cache: expiry, renewal, launch sweep
  clipboard.js          copy and select-copy
  format.js             time, tool-call summaries, execution-mode labels
  manual-content.js     generated user-manual body
store/index.js          global state, method calls and live event handling
pages/                  launch / pair / sessions / chat / knowledge / files / file / select /
                        settings / update / feedback / manual
scripts/gen-icons.mjs   generates Android icons and 9-patch splash images (pure Node)
static/                 icons and splash assets
test/                   unit tests (crypto compatibility, storage, update, Markdown, ...)
```

## Development

Node 22+.

```bash
npm install
npm test
```

To run the web build, open the project in HBuilderX and use *Run → Run to browser*; the build output
lands in `unpackage/dist/build/web/`. `index.html` must keep
`<script type="module" src="/main.js"></script>`.

Regenerate icons:

```bash
node scripts/gen-icons.mjs
```

## H5 / PWA

The same sources compiled for H5 give you an installable PWA: open the site in a mobile browser,
use *Add to Home Screen*, and it runs in its own window and still opens the last loaded shell when
offline.

After an H5 build you must run the asset script once — HBuilderX copies `static/` and the built
`assets/` only, it never moves `pwa/` to the site root, and a Service Worker only gets whole-site
scope when it is served from the root. Both steps are now one command (from the repository root):

```bash
node pilot/scripts/build-app-web.mjs           # HBuilderX CLI build + PWA shell injection
node pilot/scripts/build-app-web.mjs --check   # check only: sources newer than output? shell in place?
node pilot/scripts/build-app-web.mjs --cli "/d/soft/HBuilderX.4.24.2024072208/HBuilderX/cli.exe"
```

`build-app-web.mjs` locates the HBuilderX CLI itself (`--cli`, then `HBUILDERX_CLI`, then the usual
`D:\soft\HBuilderX.*`, `Program Files` and `/Applications` locations). Exit codes: 0 = output ready,
1 = build failed or output rejected, 2 = CLI not found.

To see what the session Links and Memory pages actually render, run the end-to-end check. It starts
its own static server, seeds a fake pairing plus cached history/memory, and asserts that both pages
show content and that a link in the transcript is actually clickable (needs a Chromium/Edge with a
DevTools port open):

```bash
node pilot/scripts/verify-app-h5.mjs                     # default output + CDP 9333 + port 4189
node pilot/scripts/verify-app-h5.mjs --cdp 9334 --json   # other debug port / machine-readable output
```

Exit codes: 0 = all three assertions pass, 1 = an assertion failed (details on stderr), 2 = build
output missing or the debug port is unreachable.

To re-inject the shell without rebuilding, use the lower-level script:

```bash
node pilot/scripts/prepare-app-web.mjs            # copy files + self-check
node pilot/scripts/prepare-app-web.mjs --check    # self-check only (CI: exit 1 when it fails)
node pilot/scripts/prepare-app-web.mjs --dir <h5 build dir>
```

It does four things:

1. copies `pwa/manifest.webmanifest` and `pwa/sw.js` to the build root;
2. writes the real build output listing (`assets/`, `static/`, filenames carry a content hash) into
   `ASSET_PRECACHE` inside `sw.js`, so the very first visit pre-caches the whole site, and appends an
   8-character content fingerprint to the cache-name prefix (`pilot-link-pwa-v2-<hash>`) so a release
   actually evicts the caches of the previous one;
3. rewrites leftover absolute `/assets/…`, `/static/…` references in `index.html` to `./assets/…`,
   so one build works both at the domain root and under a `/app/` sub-path;
4. checks that `index.html` references the manifest and a theme-color, and that every icon in the
   manifest exists with the declared PNG size.

Step 2 is not optional. On the first visit the page's script requests fire before the Service Worker
controls anything; without a pre-cache list, an offline reload gets `index.html` but no
`assets/index-*.js` and renders a blank page (measured on macOS Edge, 2026-11-19). By the same
reason, **re-run the script after every H5 build**: new output means new hashed filenames, and a
stale list leaves the cache empty — `--check` returns 1 for exactly that case.

`h5.router.base` in `manifest.json` is `./` so the runtime also loads lazy chunks relatively;
without it a sub-path deployment serves the first screen but sends every later `assets/` request to
the site root.

Deployment needs **HTTPS**. Browsers disable Service Workers over plain HTTP (including LAN IPs);
the page still works there, it just has no offline or install support — the registration helper in
`main.js` returns early outside a secure context instead of logging errors.

The live copy is served from `https://pilot.medpilot.cc/app/` (this replaced the hand-written
companion PWA that used to live on the same path):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File pilot/scripts/deploy-app-web.ps1 `
  -User root -Server medpilot.cc -RemoteOwner www:www
```

The script first runs `build-app-web.mjs --check` so a stale build cannot be published, snapshots the
live `/app/` into `/www/wwwroot/site-backups/`, uploads into `/app.new` comparing every SHA-256,
swaps the directory, then re-downloads `index.html`, `sw.js` and `manifest.webmanifest` over HTTPS to
compare bytes. `-WhatIf` lists the files it would upload; `-SkipBackup` skips the snapshot.

Where the web build differs from the Android app:

| Capability | Android app | Web / PWA |
| --- | --- | --- |
| Background keep-alive | foreground service + wake lock | browser-managed, may be suspended, reconnects on return |
| Saving files | app-private directory plus cache | Blob download into the browser's downloads, no app cache |
| System share | `plus.share` | `navigator.share`, clipboard fallback |
| HTML preview | isolated WebView | download only, never executed (pairing secrets live on this origin) |
| Updates | download wgt / APK | reload the page for the latest version |
| Pairing by QR | `uni.scanCode` opens the camera | browsers cannot open the camera here, so the primary entry is pasting the pairing link |

The settings page branches on `lib/platform.js`: in a browser it hides native-only entries
(background keep-alive, download cache) and shows the matching explanation and reload button instead.
The pairing page uses the same `isWebRuntime()` check to swap *Scan the QR code* for a *Paste a pairing
link* hint, and reads the clipboard through `navigator.clipboard.readText()` when available.

## Packaging for Android

Two routes, both documented in detail by uni-app: **cloud packaging** in HBuilderX (needs an account
and the app's certificate) or **offline packaging** with the Android SDK and this repository's native
shell under `native/`. Offline packaging needs the Gradle project, the offline SDK and
`zip4j` (without it the APK installs but in-app hot updates fail).

DCloud validates an offline appkey against **appid + package name + certificate SHA1** together and
reports nothing but "AppKey not configured or misconfigured" when any of them differs. The controller
app's triple is `__UNI__71B4F08` / `cc.medpilot.pilot` / the `pilot` alias in the local
`android-keystore.jks`. After re-applying an appkey or changing the certificate, edit `APP_KEY` in
`pilot/scripts/prepare-app-android.mjs` only and let the script write the offline project:

```bash
node pilot/scripts/prepare-app-android.mjs --check   # verify appid / package / appkey / permissions, exit 1 on drift
node pilot/scripts/prepare-app-android.mjs           # write those constants into the offline project
```

The script deliberately leaves `versionCode` / `versionName` in `build.gradle` and `appver` in
`dcloud_control.xml` alone: they are the **shell version**, changed only for a full APK release,
while a wgt release only bumps `manifest.json`.

Every release:

1. Bump `versionName` / `versionCode` in `manifest.json`;
2. Build the APK and compute its SHA-256;
3. Publish the APK plus a `latest.json` manifest (size + sha256) over HTTPS;
4. Update the download page.

### Hot updates (wgt)

Small changes to `pages/`, `lib/`, `App.vue` that do not touch native modules, permissions, icons or
the SDK can ship as a uni-app resource package instead of a full APK:

- The wgt version must be greater than the shell's `versionName`;
- After installing a wgt, `plus.runtime.version` reports the resource version; the app keeps a local
  record (`pilot-app.update-wgt.v1`) so the same update is not offered twice;
- The client treats the `wgt` field as optional: a missing or wrong-hosted resource simply falls back
  to the full update;
- A shell that has never shipped wgt support must be replaced by a full APK first.

## Security

Report vulnerabilities privately — see [SECURITY.md](SECURITY.md). Messages are end-to-end encrypted;
the connector never sees plaintext, session content or keys.

## License

[Apache License 2.0](LICENSE), copyright 2026 rigongyizu. Keep the copyright notice and the
[`NOTICE`](NOTICE) file, and state the changes in files you modified.

Third-party components (@noble, uni-app, ...) are listed in [`NOTICE`](NOTICE).
