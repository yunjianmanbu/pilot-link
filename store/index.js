/**
 * 全局状态与连接管理。
 *
 * 页面只读写这里的状态；WebSocket 连接保存在模块内，
 * 切换页面不会断开，锁屏或切到后台后回到前台会自动重连。
 */

import { reactive } from 'vue'
import { LONG_TIMEOUT, RelayClient } from '../lib/client.js'
import { initI18n, t } from '../lib/i18n.js'
import {
  buildKnowledgePairs,
  filterKnowledgePairs,
  searchLocalKnowledge
} from '../lib/knowledge.js'
import {
  extractSessionLinks,
  normalizeSessionLinks,
  normalizeSessionTools,
  SESSION_LINK_LIMIT,
  SESSION_TOOL_LIMIT
} from '../lib/session-resources.js'
import { mergeSessionsSnapshot } from '../lib/live-state.js'
import { createKeyPair, exportKey } from '../lib/pair-crypto.js'
import { codePairingPayload, joinPairing } from '../lib/pairing.js'
import { normalizePlan } from '../lib/plan.js'
import { normalizeBatchPlan } from '../lib/batches.js'
import { resolveDefaultWorkspace, workspacePathKey } from '../lib/default-workspace.js'
import { decideTailSync } from '../lib/tail-sync.js'
import { earlierContinue } from '../lib/history-page.js'
import { doneUnreadIds } from '../lib/finished-sessions.js'
import { classifyListAllFailure } from '../lib/scheduled-overview.js'
import { isEvolutionNoticeTopic } from '../lib/evolution-topics.js'
import { isDesktopOnlyNotice } from '../lib/notice-filter.js'
import { isEvolutionMethod } from '../lib/evolution-methods.js'
import { keepLinkAlive, releaseLinkKeepAlive } from '../lib/background-link.js'
import {
  BG_HIDE_KEY,
  BG_REPORT_KEY,
  buildHideMarker,
  createRuntimeSession,
  evaluateBackgroundReturn,
  readStoredJson,
  removeStoredKey,
  writeStoredJson
} from '../lib/background-report.js'
import { isBatteryUnrestricted } from '../lib/background-settings.js'
import {
  getKeepAliveStatus,
  startKeepAliveService,
  stopKeepAliveService
} from '../lib/keepalive-service.js'
import { applyNavBarColor, themeBackground } from '../lib/nav-bar.js'
import { CUSTOM_FIELDS, PAGE_ROOT_SELECTORS, customCss, customIsDark, normalizeHex } from '../lib/theme-custom.js'
import {
  OFFLINE_TODO_LIMIT,
  clearDraft,
  clearOfflineCache,
  clearSessionsCache,
  loadAccent,
  loadButtonScheme,
  loadContrast,
  loadCustomTheme,
  loadFontSize,
  loadHistoryCache,
  loadHistoryCacheAll,
  loadKnowledgeCache,
  loadOfflineTodos,
  loadPairings,
  loadPhoneId,
  loadPhoneName,
  loadSessionModes,
  loadSaturation,
  loadSessionsCache,
  loadScheduledCache,
  loadSessionMemoryCache,
  loadThemeMode,
  loadTodosCache,
  loadUnreadSessions,
  normalizeButtonScheme,
  normalizePairingAlias,
  pairingExpiredLocally,
  pairingLabel,
  removePairing,
  saveAccent,
  saveButtonScheme,
  saveContrast,
  saveCustomTheme,
  saveFontSize,
  saveHistoryCache,
  saveKnowledgeCache,
  saveOfflineTodos,
  savePairing,
  savePhoneName,
  saveSessionModes,
  saveSaturation,
  saveSessionsCache,
  saveScheduledCache,
  saveSessionMemoryCache,
  saveThemeMode,
  saveTodosCache,
  saveUnreadSessions,
  setActivePairing
} from '../lib/storage.js'
import {
  normalizeRemoteHost,
  normalizeRemoteHostList,
  normalizeReversePeerList
} from '../lib/remote-pilots.js'

// 会话页首屏只取最近这么多条消息；更早的记录按需加载。
// App 端的逻辑层和视图层是分开的，一次塞给视图太多消息会明显卡顿。
const HISTORY_PAGE_SIZE = 25
// 流式回复的增量按时间片合并后再更新界面，避免每个 token 都跨层刷新一次。
const STREAM_FLUSH_MS = 80
// 资源面板（链接/工具/记忆/会话记录）的请求超时：这些数据都在电脑端内存里，
// 正常是一瞬间返回。用默认的 20s / 60s 会在「中继连着但电脑端没响应」时
// 把页面钉在 loading 上一分多钟，用户看到的就是「点了没反应、一直空」。
const RESOURCE_TIMEOUT = 8_000
// `sessions.get` 兜底要读会话正文，比纯清单慢一点。
const RESOURCE_FALLBACK_TIMEOUT = 12_000
const SESSIONS_CACHE_SAVE_MS = 5_000
// 回到前台后定期对账：中继事件偶尔丢失时，几秒内也能自动恢复运行状态和待办。
const FOREGROUND_SYNC_MS = 20_000
const FOREGROUND_PROBE_TIMEOUT = 5_000
// 前台服务启动失败时的重试间隔（毫秒）。plus 刚就绪、页面刚回前台时
// 偶尔会拿不到 Activity，重试几次比只试一次稳。
const KEEPALIVE_RETRY_MS = [1_000, 3_000, 8_000]
// 每次 JS 运行时生成一次；冷启动后会变，用来判断后台期间进程有没有被回收。
const runtimeSession = createRuntimeSession()

export const store = reactive({
  ready: false,
  booting: false,
  needPair: false,
  pairing: null,
  pairings: [],
  phoneName: '',
  deviceName: '',
  // 每台已配对电脑当前的连接状态（deviceId → idle/connecting/connected/reconnecting）。
  // 切走的那台仍在后台连着，列表里据此显示它还活着。
  deviceStates: {},
  // 电脑端 App 版本，用于「电脑端更新」卡片；旧版电脑端没有该字段时为空。
  agentVersion: '',
  // 电脑端应用内更新状态（status/version/progress…），由 update.changed 推送。
  desktopUpdate: null,
  // null 表示还没探测过；false 表示电脑端确实不认识 update.* 操作（旧版）。
  desktopUpdateSupported: null,
  // 手机端自进化面板：所选工作区、状态快照、个人源码状态。
  // evolutionHost = 这台电脑是否提供自进化：产品版发 false，整套入口与通知都
  // 不出现；null 表示还没拿到 device.info（无值时不隐藏，避免握手期间闪一下）。
  evolutionHost: null,
  evolution: null,
  evolutionLoading: false,
  evolutionError: '',
  evolutionWorkspace: '',
  evolutionAction: '',
  evolutionSupported: null,
  evolutionPersonal: null,
  evolutionPersonalHasKey: false,
  evolutionPersonalLoading: false,
  evolutionPersonalError: '',
  // 自升级循环（改代码 → 题库 → 合并 → 发版）：候选列表与后台输出。
  evolve: null,
  evolveLoading: false,
  evolveError: '',
  evolveBusy: '',
  evolveSupported: null,
  evolutionPersonalBusy: null,
  // 反思（自问）：配置与报告都留在电脑端，手机只读写同一份并手动触发一次。
  // null 表示还没读过；reflectSupported=false 表示电脑端版本太旧。
  reflect: null,
  reflectLoading: false,
  reflectError: '',
  reflectSupported: null,
  // 正在进行的动作（saving / running / testing / clearing），用于禁用按钮。
  reflectAction: '',
  reflectReport: null,
  reflectReportLoading: false,
  // 自愈记录：失败 → 提案 → 用户确认 → 电脑上开修复会话。
  // null 表示还没读过；selfHealSupported=false 表示电脑端版本太旧。
  selfHeal: null,
  selfHealLoading: false,
  selfHealError: '',
  selfHealSupported: null,
  // 正在确认/忽略的那条记录 id，用于禁用按钮。
  selfHealAction: '',
  // 电脑端「无任务时重启」（与更新安装解耦）：null 表示还没读过。
  appRestart: null,
  appRestartBusy: false,
  // 超级 Pilot：电脑主引擎故障时的应急修复通道。
  superStatus: null,
  superMessages: [],
  superLoading: false,
  superBusy: '',
  superError: '',
  superSupported: null,
  // 观察者：只读的任务简报与问答，材料都在电脑端，手机只负责显示。
  observerScope: 'run',
  observerBrief: null,
  observerLoading: false,
  observerAsking: false,
  observerError: '',
  observerAsked: [],
  observerSupported: null,
  themeMode: 'system',
  theme: 'dark',
  // 自定义配色：只存用户在设置页改过的色项，缺省项由 lib/theme-custom.js 补默认值。
  customTheme: {},
  // 字号：standard（默认原字号）/ large / xlarge，页面根节点切换 font-* class。
  fontSize: 'standard',
  // 对比度 / 饱和度：standard（默认）/ low / high，页面根节点切换对应 class。
  contrast: 'standard',
  saturation: 'standard',
  // 主题色：dream（默认，与 Dream 桌面客户端同色）/ graphite（纯黑白）/
  // pine / indigo / clay / ocean / moss / plum / rose / sand / orange / celadon / claude。
  accent: 'dream',
  // 按钮配色：accent（跟随主题）/ mono（黑白）/ soft（柔和）/ outline（分层填充）。
  buttonScheme: 'accent',
  connectionState: 'idle',
  connectionMessage: '',
  // 当前连接方式：'lan' 局域网直连；'relay' 云端中继。
  connectionTransport: '',
  agentOnline: false,
  serverError: '',
  pairBusy: false,
  pairError: '',
  // 后台保持的诊断：前台服务是否启动、系统是否还限制后台、上次后台回来的结果。
  keepAliveState: 'off',
  keepAliveError: '',
  batteryUnrestricted: null,
  backgroundReport: null,

  sessions: [],
  roots: [],
  // 工作区「归一化路径 → 电脑端显示名」。电脑侧栏显示的是这个名字（应用工作区是
  // 应用中文名，如「储值台账」），手机端分组标题、新建提示、聊天页副标题都取它，
  // 不能退回到目录末段的名字，否则同一个工作区两端叫法不一致。
  workspaceNames: {},
  // 电脑端设置的默认工作区：手机端「新建任务」的落点，连上时由 workspaces.list 回传。
  // 空串 = 旧版电脑端没返回，页面按原逻辑弹目录选择器。
  defaultWorkspacePath: '',
  // 电脑端授权的目录：手机可以在这些目录下新建工作区。
  workspaceRoots: [],
  defaultMode: 'auto',
  sessionModes: {},
  activeRuns: {},
  // 任务结束但用户还没打开会话：sessionId -> { status: 'done' | 'failed', at }。
  unreadSessions: {},
  queue: [],
  // 当前会话的待办：只暂存在电脑端，点「发送」才会真正提交。
  todos: [],
  todosSessionId: '',
  todosLoading: false,
  todoBusy: false,
  // 当前会话的定时任务；只在电脑端保存和执行。
  scheduled: [],
  scheduledSessionId: '',
  scheduledLoading: false,
  scheduledBusy: false,
  // 首页「全部定时任务」的跨会话分组，只读缓存：打开首页时静默拉一次。
  scheduledAllGroups: [],
  scheduledAllAt: '',
  // 最近一次跨会话读取的诊断（来源 / 错误文案 / 耗时）。弹层读不到时用它
  // 说清楚是「链路没通」还是「还没读到」，而不是一律「还没有定时任务」。
  scheduledAllDiag: null,
  // 会话列表的待办数量：sessionId -> 未发送条数。
  todoCounts: {},
  permissions: [],
  respondingPermissions: {},

  currentSessionId: '',
  currentSession: null,
  newChat: null,
  messages: [],
  messageIds: {},
  historyBefore: null,
  // 会话记录命中后定位到的消息；页面据此高亮并滚动到对应位置。
  focusMessageId: '',
  // 当前窗口是从旧消息加载的，后面还有更新的消息，用「回到最新」补齐。
  historyNewer: false,
  historyLoading: false,
  historyToken: 0,
  // 上次拉取尾部时电脑端记录的 messageCount；和会话列表里的最新值比较，
  // 用来发现「运行结束事件丢了、本地还停在上一页」的情况。
  tailCount: 0,
  pendingHistoryReload: '',
  streamRunId: '',
  streamText: '',
  streamReasoning: '',
  sending: false,
  stopBusy: false,
  pauseBusy: false,
  loadingSessions: false,
  // 远程 Pilot 管理（控制端视角）：null 表示还没读过；
  // remoteSupported=false 表示电脑端版本较旧，不认识 remote.* 操作。
  remoteHosts: null,
  remotePeers: null,
  remoteLoading: false,
  remoteError: '',
  remoteSupported: null,
  remoteBusyId: '',
  remotePairBusy: ''
})

let client = null
// 每台已配对的电脑各保持一条连接：切换电脑只换「当前」指针，不再断开重连。
// 键是 deviceId；client 始终指向 store.pairing 那一台，其余代码照旧通过 client 取当前连接。
const clients = new Map()
let initialized = false
let lastActiveHint = 0
// 本地事实时间：请求响应晚到且内容更旧时，用它判断是否保留本地状态。
const todoFactsAt = {}
const runFactsAt = {}
const planFactsAt = {}
// 已知在运行的会话：结束事件丢失时（App 被后台回收等），
// 下一次会话快照发现它已不在运行，也能补上「已完成」标记。
const runningWatch = new Map()
let foreground = true
let foregroundTimer = null
let foregroundProbe = null
let keepAliveRetryTimer = null
let liveRefreshPromise = null
let networkListenerBound = false
// 「最后一条是我的指令但没有回答」这个备选信号最多每 30 秒用一次。
let tailFallbackAt = 0

function toast(message, icon = 'none', duration = 2200) {
  try {
    uni.showToast({ title: String(message).slice(0, 120), icon, duration })
  } catch {
    // ignore
  }
}

export function notify(message) {
  toast(message)
}

/* ------------------------------------------------------------------ */
/* 主题                                                                */
/* ------------------------------------------------------------------ */

let latestSystemTheme = ''
let themeListenerBound = false

function detectSystemTheme() {
  try {
    const info = uni.getSystemInfoSync()
    if (info?.theme === 'light' || info?.theme === 'dark') return info.theme
  } catch {
    // ignore
  }
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
    }
  } catch {
    // ignore
  }
  return 'dark'
}

let systemBarRetryTimers = []

/**
 * 系统栏图标该用深色还是浅色。
 *
 * 自定义配色没有预设的深/浅两套，按用户选的页面底色亮度决定：底色深就用
 * 浅色图标，反之相反。否则用户把底色改成浅色时状态栏图标会直接看不到。
 */
function resolvedBarTheme() {
  if (store.accent === 'custom') return customIsDark(store.customTheme) ? 'dark' : 'light'
  return store.theme === 'light' ? 'light' : 'dark'
}

/** 立刻按当前主题同步一次状态栏与底部导航栏。 */
function syncSystemBarsNow() {
  const resolved = resolvedBarTheme()
  const background = themeBackground(resolved, store.accent, store.contrast, store.customTheme)
  try {
    if (typeof uni !== 'undefined' && typeof uni.setBackgroundColor === 'function') {
      uni.setBackgroundColor({
        backgroundColor: background,
        backgroundColorTop: background,
        backgroundColorBottom: background,
        fail: () => {}
      })
    }
  } catch {
    // ignore
  }
  try {
    if (typeof plus !== 'undefined' && plus?.navigator?.setStatusBarBackground) {
      plus.navigator.setStatusBarBackground(background)
    }
  } catch {
    // ignore
  }
  try {
    if (typeof plus !== 'undefined' && plus?.navigator?.setStatusBarStyle) {
      plus.navigator.setStatusBarStyle(resolved === 'light' ? 'dark' : 'light')
    }
  } catch {
    // ignore
  }
  // 底部导航栏同样跟着主题走：鸿蒙默认浅色，深色页面底部会留白。
  applyNavBarColor(resolved, null, store.accent, store.contrast, store.customTheme)
  // H5：把 <html>/<body> 的底色对齐页面画布（见 syncWebCanvasColor）。
  syncWebCanvasColor(background)
}

/**
 * H5 画布兜底：让 <html>/<body> 的底色等于页面真正刷上的颜色。
 *
 * `index.html` 里那层底色是按系统 prefers-color-scheme 写死的（深色 #131417），
 * 而 App 内的主题是用户自选的，两者相反时（系统深色 + App 浅色最典型），页面
 * 内容一旦超出一屏，露出来的就是一块黑色空缺。这里以当前可见页（栈顶 .page）
 * 实际生效的 backgroundColor 为准（它才是用户看到的底色），取不到再退回 --page，
 * 最后才用按主题算出的值。
 */
function syncWebCanvasColor(fallback, retried = false) {
  try {
    if (typeof document === 'undefined' || !document.documentElement) return
    if (typeof document.querySelector !== 'function' || typeof document.querySelectorAll !== 'function' || typeof getComputedStyle !== 'function') return
    // uni-app 的 H5 路由会把旧页留在 DOM 里（display: none），所以取最后一张
    // 真正可见的页面根节点，而不是简单取集合末尾。根类不只有 .page：任务类页
    // 是 .page-host、进化页 .evolution-page、启动页 .launch、网页预览 .preview-host。
    const pages = Array.from(document.querySelectorAll(PAGE_ROOT_SELECTORS.join(',')))
    const visible = pages.filter((el) => {
      const rect = el.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0
    })
    const active = visible.length ? visible[visible.length - 1] : pages[pages.length - 1] || null
    let color = ''
    if (active) {
      const computed = getComputedStyle(active)
      const bg = String(computed.backgroundColor || '').trim()
      // transparent / rgba(0, 0, 0, 0) 说明这层没刷底色，改用语义 token。
      const opaque = bg && !/^rgba?\(0, 0, 0, 0\)$/.test(bg) && bg !== 'transparent'
      color = opaque ? bg : String(computed.getPropertyValue('--page') || '').trim()
    }
    if (!color && !retried && typeof setTimeout === 'function') {
      // 首屏刚启动时页面根节点还没挂上，稍后再对齐一次。
      const timer = setTimeout(() => syncWebCanvasColor(fallback, true), 300)
      if (typeof timer?.unref === 'function') timer.unref()
      return
    }
    const value = color || fallback
    if (!value) return
    document.documentElement.style.backgroundColor = value
    if (document.body) document.body.style.backgroundColor = value
  } catch {
    // 没有 document 的宿主（小程序逻辑层、Node 测试）直接跳过。
  }
}

/**
 * 系统状态栏和底部导航栏一起对齐当前主题。
 *
 * 只调 setStatusBarStyle 不够：浅色模式下如果原生状态栏底色还是黑的，
 * 深色图标会直接消失。页面 onShow 里也调用一次，避免页面切换或 ROM
 * 回到前台后把原生配色重置掉。
 *
 * 页面切换动画、键盘弹出和部分 ROM 会在 onShow 之后再把状态栏恢复成
 * 主题默认的白色文字（会话页最明显）。这里补几次延迟同步，始终读取
 * 当时的 store.theme，页面已经切走也只是重复设置同一套颜色。
 */
export function applySystemBars() {
  syncSystemBarsNow()
  if (typeof plus === 'undefined' || !plus) return
  for (const timer of systemBarRetryTimers) clearTimeout(timer)
  systemBarRetryTimers = [80, 350, 900].map((delay) => {
    const timer = setTimeout(() => {
      systemBarRetryTimers = systemBarRetryTimers.filter((item) => item !== timer)
      syncSystemBarsNow()
    }, delay)
    // Node 测试环境不阻止进程退出。
    if (typeof timer?.unref === 'function') timer.unref()
    return timer
  })
}

function applyTheme() {
  const mode = store.themeMode
  const resolved =
    mode === 'light' || mode === 'dark' ? mode : latestSystemTheme || detectSystemTheme()
  store.theme = resolved
  applyCustomThemeStyle()
  applySystemBars()
}

const CUSTOM_STYLE_ID = 'pilot-custom-theme'

/**
 * 把自定义配色写成一条 `.page,.page-host,...{...!important}` 规则注入 <head>。
 *
 * 选择器要用页面根类（见 PAGE_ROOT_SELECTORS）：各页根节点并不都叫 `.page`，
 * 进化页/启动页/任务类页/网页预览是另外四个类名。页面根节点上还挂着
 * `.theme-light` / `.accent-*` / `.contrast-*`，它们都是普通声明，注入的规则带
 * !important 才能胜出；切回预设配色时把这条规则删掉，不需要改任何页面模板。
 * 没有 document 的宿主（Node 测试）直接跳过。
 */
function applyCustomThemeStyle() {
  try {
    if (typeof document === 'undefined' || !document || !document.head) return
    let node = document.getElementById(CUSTOM_STYLE_ID)
    if (store.accent !== 'custom') {
      if (node) node.remove()
      return
    }
    if (!node) {
      node = document.createElement('style')
      node.id = CUSTOM_STYLE_ID
      document.head.appendChild(node)
    }
    node.textContent = customCss(store.customTheme, {
      contrast: store.contrast,
      saturation: store.saturation
    })
  } catch {
    // 注入失败只影响自定义配色，不影响其余主题。
  }
}

function initTheme() {
  store.themeMode = loadThemeMode()
  store.customTheme = loadCustomTheme()
  store.fontSize = loadFontSize()
  store.contrast = loadContrast()
  store.saturation = loadSaturation()
  store.accent = loadAccent()
  store.buttonScheme = loadButtonScheme()
  latestSystemTheme = detectSystemTheme()
  applyTheme()
  if (themeListenerBound || typeof uni.onThemeChange !== 'function') return
  themeListenerBound = true
  uni.onThemeChange((event) => {
    latestSystemTheme = event?.theme === 'light' ? 'light' : 'dark'
    if (store.themeMode === 'system') applyTheme()
  })
}

/** 外观设置：system（跟随系统）/ light / dark。 */
export function setThemeMode(mode) {
  store.themeMode = mode === 'light' || mode === 'dark' ? mode : 'system'
  saveThemeMode(store.themeMode)
  applyTheme()
}

/** 字号：standard（默认）/ large / xlarge。 */
export function setFontSize(size) {
  store.fontSize = size === 'large' || size === 'xlarge' ? size : 'standard'
  saveFontSize(store.fontSize)
}

/** 对比度：standard（默认）/ low / high。 */
export function setContrast(contrast) {
  store.contrast = contrast === 'low' || contrast === 'high' ? contrast : 'standard'
  saveContrast(store.contrast)
  // 自定义配色的整张 token 表都收在注入的那条 !important 规则里，.contrast-* 已被
  // 盖掉；不重算注入内容，用户在自定义配色下选对比度就是点了个不动的开关。
  applyCustomThemeStyle()
  applySystemBars()
}

/** 饱和度：standard（默认）/ low / high。 */
export function setSaturation(saturation) {
  store.saturation = saturation === 'low' || saturation === 'high' ? saturation : 'standard'
  saveSaturation(store.saturation)
  applyCustomThemeStyle()
}

/** 主题配色：dream（默认，与 Dream 桌面客户端同色）、graphite（黑白）、十款低饱和预设，以及 custom（用户逐项改色）。 */
export function setAccent(accent) {
  store.accent =
    accent === 'dream' ||
    accent === 'graphite' ||
    accent === 'custom' ||
    accent === 'pine' ||
    accent === 'indigo' ||
    accent === 'clay' ||
    accent === 'ocean' ||
    accent === 'moss' ||
    accent === 'plum' ||
    accent === 'rose' ||
    accent === 'sand' ||
    accent === 'orange' ||
    accent === 'celadon' ||
    accent === 'claude'
      ? accent
      : 'graphite'
  saveAccent(store.accent)
  // 每套配色都会改窗口底色，重新应用一次状态栏与系统导航栏。
  applyTheme()
}

/**
 * 自定义配色：改一项颜色。
 *
 * 色值无效（不是 #rgb/#rrggbb）时不动，返回 false，让设置页保留用户输入；
 * 写入后顺手切到 custom 预设，否则改了颜色却仍在预设配色下，看起来像没生效。
 */
export function setCustomColor(key, value) {
  const field = CUSTOM_FIELDS.find((item) => item.key === key)
  const hex = normalizeHex(value)
  if (!field || !hex) return false
  store.customTheme = { ...store.customTheme, [key]: hex }
  saveCustomTheme(store.customTheme)
  if (store.accent !== 'custom') {
    store.accent = 'custom'
    saveAccent(store.accent)
  }
  applyTheme()
  return true
}

/** 恢复默认配色：清掉全部覆盖项，回到与深色主题一致的黑白基准。 */
export function resetCustomTheme() {
  store.customTheme = {}
  saveCustomTheme(store.customTheme)
  applyTheme()
}

/** 按钮配色方案：accent（跟随主题）/ mono（黑白）/ soft（柔和）/ outline（分层填充）。 */
export function setButtonScheme(scheme) {
  store.buttonScheme = normalizeButtonScheme(scheme)
  saveButtonScheme(store.buttonScheme)
}

function currentRoute() {
  try {
    const pages = getCurrentPages()
    const last = pages[pages.length - 1]
    return last?.route || ''
  } catch {
    return ''
  }
}

function goPair(message) {
  store.needPair = true
  store.pairError = message || ''
  if (currentRoute() !== 'pages/pair/index') {
    try {
      uni.reLaunch({ url: '/pages/pair/index' })
    } catch {
      // ignore
    }
  }
}

function goSessions() {
  store.needPair = false
  if (currentRoute() !== 'pages/sessions/index') {
    try {
      uni.reLaunch({ url: '/pages/sessions/index' })
    } catch {
      // ignore
    }
  }
}

/* ------------------------------------------------------------------ */
/* 会话与事件                                                          */
/* ------------------------------------------------------------------ */

let lastSessionsCacheSaveAt = 0

function storageDeviceId() {
  return store.pairing?.deviceId || ''
}

/** 用户是否正停留在这个会话的聊天页；只有这种情况下结束时不需要留标记。 */
function isViewingSession(sessionId) {
  const key = String(sessionId || '')
  return Boolean(
    key &&
      foreground &&
      store.currentSessionId === key &&
      currentRoute() === 'pages/chat/index'
  )
}

function markSessionUnread(sessionId, status) {
  const key = String(sessionId || '')
  if (!key) return
  store.unreadSessions[key] = {
    status: status === 'failed' ? 'failed' : 'done',
    at: Date.now()
  }
  saveUnreadSessions(storageDeviceId(), store.unreadSessions)
}

function clearSessionUnread(sessionId) {
  const key = String(sessionId || '')
  if (!key || !store.unreadSessions[key]) return
  delete store.unreadSessions[key]
  saveUnreadSessions(storageDeviceId(), store.unreadSessions)
}

function watchRunning(sessionId, runId, at = Date.now()) {
  const key = String(sessionId || '')
  if (!key) return
  runningWatch.set(key, { runId: String(runId || ''), at: Number(at) || 0 })
}

function unwatchRunning(sessionId, runId = '') {
  const key = String(sessionId || '')
  const entry = runningWatch.get(key)
  if (!entry) return
  // runId 对不上说明已经开始新一轮，旧运行结束不能清掉新的观察记录。
  if (!runId || !entry.runId || entry.runId === String(runId)) runningWatch.delete(key)
}

function settleRunningWatch(rows, requestedAt = 0) {
  if (!runningWatch.size) return
  for (const [sessionId, entry] of [...runningWatch]) {
    // 请求发出后才开始的运行，不能用更旧的快照判断它已经结束。
    if (requestedAt && entry.at > requestedAt) continue
    const row = rows.find((item) => item.id === sessionId)
    if (!row) {
      runningWatch.delete(sessionId)
      continue
    }
    if (row.running) {
      if (row.runId) watchRunning(sessionId, row.runId, entry.at)
      continue
    }
    runningWatch.delete(sessionId)
    if (row.paused) continue
    if (isViewingSession(sessionId) || store.unreadSessions[sessionId]) continue
    markSessionUnread(sessionId, 'done')
  }
}

/** 会话列表写盘做节流：只用于下次冷启动秒开，不需要每次都写。 */
// 缓存会保留运行信息，仅用于冷启动后判断任务是否已经结束；展示前仍会去掉，
// 避免断网时把上次的「运行中」显示成假状态。
function withoutRunState(session) {
  if (!session || typeof session !== 'object') return session
  const { running, runId, runInstruction, runStartedAt, ...rest } = session
  // 缓存里的「运行中」批次同样不可信：App 冷启动时电脑可能已经把这批跑完了，
  // 留着会让面板一直停在「运行中」。连上电脑后由 batches.changed 重新给真值。
  if (rest.batches && Array.isArray(rest.batches.items)) {
    rest.batches = {
      ...rest.batches,
      items: rest.batches.items.map((item) =>
        item && item.status === 'running' ? { ...item, status: 'pending' } : item
      )
    }
  }
  return rest
}

/* ------------------------------------------------------------------ */
/* Pilot 数据适配                                                      */
/* ------------------------------------------------------------------ */

// Pilot 的三种执行模式。手机端沿用同一套取值，切换时直接写回电脑端的会话。
// auto = 全部自动，manual = 只读自动，ask = 逐条审批。
export const APPROVAL_MODES = ['auto', 'manual', 'ask']
export const DEFAULT_APPROVAL_MODE = 'auto'

const LEGACY_APPROVAL_MODES = {
  acceptEdits: 'auto',
  plan: 'manual',
  dontAsk: 'manual'
}

export function normalizeApprovalMode(mode) {
  if (LEGACY_APPROVAL_MODES[mode]) return LEGACY_APPROVAL_MODES[mode]
  return APPROVAL_MODES.includes(mode) ? mode : DEFAULT_APPROVAL_MODE
}

function toMillis(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const time = Date.parse(String(value || ''))
  return Number.isFinite(time) ? time : 0
}

const DESKTOP_UPDATE_STATUSES = new Set([
  'idle',
  'disabled',
  'checking',
  'up-to-date',
  'available',
  'downloading',
  'ready',
  'installing',
  'error'
])

/** 电脑端 UpdateState -> 手机界面状态；不认识的新状态一律当 idle。 */
export function normalizeDesktopUpdate(state) {
  if (!state || typeof state !== 'object') return null
  const status = DESKTOP_UPDATE_STATUSES.has(state.status) ? state.status : 'idle'
  const release =
    state.release && typeof state.release === 'object'
      ? {
          version: String(state.release.version || ''),
          date: String(state.release.date || ''),
          size: Number(state.release.size) || 0,
          notes: String(state.release.notes || '')
        }
      : null
  const total = Number(state.total) || 0
  const transferred = Number(state.transferred) || 0
  // 电脑端进度是 0–1，手机界面统一用百分比。
  const raw = Number(state.progress)
  const progress = Number.isFinite(raw)
    ? Math.max(0, Math.min(100, Math.round(raw * 100)))
    : total > 0
      ? Math.min(100, Math.round((transferred / total) * 100))
      : 0
  return {
    status,
    // dev 通道的电脑不联网：检查、取包与校验全在本机完成。手机上需要据它改名
    // 文案，否则会出现「下载更新」这种描述不存在的动作。
    channel: state.channel === 'dev' ? 'dev' : 'production',
    currentVersion: String(state.currentVersion || ''),
    release,
    progress,
    transferred,
    total,
    message: String(state.message || ''),
    checkedAt: state.checkedAt || null,
    canInstall: state.canInstall !== false,
    // 电脑装在 Program Files 这类目录时，安装会触发 Windows UAC。
    elevationRequired: state.elevationRequired === true,
    // 新电脑端会改成装到当前用户目录，从而绕过 UAC；旧电脑端不会带这个字段。
    relocatingToUserDir: state.relocatingToUserDir === true,
    // 「空闲重启」已排定：电脑不会立刻退出，等任务全部结束后自己装。
    installWhenIdle: state.installWhenIdle === true,
    // 正在执行的任务数。旧电脑端不上报，用 null 表示「不知道」，界面按 0 处理，
    // 否则会把「旧版电脑」误显示成「有任务在跑」。
    activeRuns: Number.isFinite(Number(state.activeRuns))
      ? Math.max(0, Math.floor(Number(state.activeRuns)))
      : null
  }
}

function applySessionPlan(sessionId, plan) {
  const key = String(sessionId || '')
  if (!key) return
  const next = normalizePlan(plan)
  planFactsAt[key] = Date.now()
  const listed = store.sessions.find((item) => item.id === key)
  if (listed) listed.plan = next
  if (store.currentSessionId !== key) return
  if (!store.currentSession) store.currentSession = { id: key, title: t("会话") }
  store.currentSession.plan = next
}

/** 电脑端推来的分批计划：面板靠它显示「第几批/共几批」，手机不推进。 */
function applySessionBatches(sessionId, batches) {
  const key = String(sessionId || '')
  if (!key) return
  const next = normalizeBatchPlan(batches)
  const listed = store.sessions.find((item) => item.id === key)
  if (listed) listed.batches = next
  if (store.currentSessionId !== key) return
  if (!store.currentSession) store.currentSession = { id: key, title: t("会话") }
  store.currentSession.batches = next
}

/** 同一个会话可能因任务目录被列两次：按 id 只留第一条（列表按更新时间倒序）。 */
function dedupeSessions(list) {
  const seen = new Set()
  const out = []
  for (const session of list) {
    const id = session?.id
    if (typeof id !== 'string' || !id || seen.has(id)) continue
    seen.add(id)
    out.push(session)
  }
  return out
}

/** Pilot 的 SessionSummary -> 手机界面使用的会话字段。 */
function normalizeSession(session) {
  if (!session || typeof session !== 'object' || typeof session.id !== 'string') return session
  const workspacePath = String(session.workspacePath || session.cwd || '')
  const workspaceName = String(session.workspaceName || session.project || '')
  // 任务目录（TASK-*）会话所属的主工作区：列表分组按它归并，任务真实目录仍留在
  // `workspacePath`（打开文件、回退点都用真实目录）。旧版电脑端没有这个字段时为空串。
  const parentWorkspacePath = String(session.parentWorkspacePath || '')
  const todoCount = Number(session.todoCount ?? session.todoPendingCount) || 0
  return {
    ...session,
    cwd: workspacePath,
    workspacePath,
    parentWorkspacePath,
    project: workspaceName,
    workspaceName,
    createdAt: toMillis(session.createdAt),
    lastModified: toMillis(session.updatedAt) || toMillis(session.createdAt),
    updatedAt: session.updatedAt || '',
    running: session.running === true,
    paused: session.paused === true,
    runId: typeof session.runId === 'string' ? session.runId : '',
    runInstruction: String(session.runInstruction || ''),
    runStartedAt: toMillis(session.runStartedAt),
    // 旧版电脑端没有这个字段：保持 null，列表中就不显示，避免出现假的 0。
    instructionCount: Number.isFinite(Number(session.instructionCount))
      ? Math.max(0, Math.round(Number(session.instructionCount)))
      : null,
    queueCount: Number(session.queueCount) || 0,
    todoCount,
    // 旧界面用 todoPendingCount 统计会话列表上的待办角标。
    todoPendingCount: todoCount,
    approvalMode: normalizeApprovalMode(session.approvalMode),
    // 旧版电脑端没有任务级模型字段；空串表示跟随项目/全局。
    sessionModelId:
      typeof session.sessionModelId === 'string' ? session.sessionModelId : '',
    plan: normalizePlan(session.plan),
    // 分批计划只随完整会话（sessions.get）下发，列表摘要里没有；不存在时为 null。
    batches: normalizeBatchPlan(session.batches)
  }
}

/** Pilot 的 StoredMessage -> blocks 结构，复用手机端已有的消息渲染。 */
function normalizeMessage(message) {
  if (!message || typeof message !== 'object') return message
  const role = ['user', 'assistant', 'system', 'tool'].includes(message.role)
    ? message.role
    : 'assistant'
  const blocks = []
  if (role === 'user' || role === 'system') {
    if (message.content) blocks.push({ type: 'text', text: String(message.content) })
    if (role === 'user') {
      if (Array.isArray(message.references)) {
        for (const path of message.references) {
          if (path) blocks.push({ type: 'reference', path: String(path) })
        }
      }
      if (Array.isArray(message.images)) {
        for (const url of message.images) {
          if (typeof url === 'string' && url.startsWith('data:image/')) {
            blocks.push({ type: 'image', url })
          }
        }
      }
    }
  } else if (role === 'assistant') {
    if (message.reasoning) blocks.push({ type: 'thinking', text: String(message.reasoning) })
    if (message.content) blocks.push({ type: 'text', text: String(message.content) })
    for (const call of Array.isArray(message.toolCalls) ? message.toolCalls : []) {
      if (!call || typeof call !== 'object') continue
      blocks.push({
        type: 'tool_use',
        name: String(call.name || t("工具")),
        input: call.arguments && typeof call.arguments === 'object' ? call.arguments : {},
        id: String(call.id || '')
      })
    }
  } else if (role === 'tool') {
    blocks.push({
      type: 'tool_result',
      content: String(message.content || ''),
      isError: message.isError === true,
      interrupted: message.interrupted === true
    })
  }
  return {
    ...message,
    role,
    blocks,
    // 消息时间字段：手机端按 createdAt 展示每条指令和回复的发送时间。
    timestamp: message.createdAt || ''
  }
}

function queuePreview(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 100)
}

function normalizeQueue(sessionId, queue) {
  return (Array.isArray(queue) ? queue : [])
    .filter((task) => task && typeof task.id === 'string')
    .map((task) => ({
      queueId: task.id,
      id: task.id,
      sessionId,
      prompt: String(task.content || ''),
      preview: queuePreview(task.content),
      createdAt: task.createdAt || '',
      // 排队项自己带的图片与参照要留住：编辑态要能看能删，插入当前任务时也要跟着走。
      images: Array.isArray(task.images)
        ? task.images.filter((url) => typeof url === 'string' && url).slice(0, 3)
        : [],
      references: Array.isArray(task.references)
        ? task.references.filter((path) => typeof path === 'string' && path.trim()).slice(0, 8)
        : []
    }))
}

function normalizeTodo(todo, offline = false) {
  if (!todo || typeof todo !== 'object') return null
  return {
    ...todo,
    id: String(todo.id || ''),
    status: todo.status === 'sent' ? 'sent' : 'pending',
    offline: offline === true || todo.offline === true
  }
}

const APPROVAL_FIELDS = [
  'command',
  'path',
  'file_path',
  'pattern',
  'query',
  'url',
  'description',
  'prompt'
]

function summarizeArguments(name, input) {
  const value = input && typeof input === 'object' ? input : {}
  if (Array.isArray(value.edits)) {
    return t("{v1} · {v2} 处修改", { v1: name || t('工具'), v2: value.edits.length })
  }
  for (const key of APPROVAL_FIELDS) {
    const candidate = value[key]
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.replace(/\s+/g, ' ').trim().slice(0, 160)
    }
  }
  try {
    return JSON.stringify(value).slice(0, 160)
  } catch {
    return ''
  }
}

/** Pilot 的 ApprovalRequest -> 审批卡片。事件里带的是 call，列表接口里带的是 arguments。 */
export function normalizeApproval(item) {
  if (!item || typeof item !== 'object') return null
  const source =
    item.call && typeof item.call === 'object' && !item.callId
      ? item.call
      : null
  const callId = String(item.callId || source?.id || item.id || '')
  if (!callId) return null
  const tool = String(item.tool || item.toolName || source?.name || t("工具"))
  const args =
    item.arguments && typeof item.arguments === 'object'
      ? item.arguments
      : source?.arguments && typeof source.arguments === 'object'
        ? source.arguments
        : {}
  const reason = String(item.reason || item.decisionReason || '')
  return {
    requestId: callId,
    callId,
    runId: String(item.runId || ''),
    sessionId: String(item.sessionId || ''),
    tool,
    toolName: tool,
    risk: String(item.risk || ''),
    arguments: args,
    summary: summarizeArguments(tool, args),
    reason,
    decisionReason: reason,
    rule: String(item.rule || ''),
    hasSuggestions: true,
    expiresAt: String(item.expiresAt || '')
  }
}

function cacheSessions() {
  if (!store.pairing?.deviceId) return
  const now = Date.now()
  if (now - lastSessionsCacheSaveAt < SESSIONS_CACHE_SAVE_MS) return
  lastSessionsCacheSaveAt = now
  saveSessionsCache(store.pairing.deviceId, store.sessions, store.roots, store.workspaceNames)
}

/**
 * 会话行本身也带运行信息。即使 chat.started / runs.list 丢了，
 * 只要会话列表拿到了 running，也补一条本地 run，界面就能显示「执行中」。
 */
function adoptRunsFromSessions(rows, requestedAt = 0) {
  const now = Date.now()
  for (const session of rows) {
    if (!session || typeof session.id !== 'string') continue
    if (!session.running || typeof session.runId !== 'string' || !session.runId) continue
    if (!requestedAt) runFactsAt[session.id] = now
    watchRunning(session.id, session.runId, requestedAt || now)
    const existing = store.activeRuns[session.runId]
    if (!existing) {
      store.activeRuns[session.runId] = {
        runId: session.runId,
        sessionId: session.id,
        cwd: session.cwd || '',
        startedAt: Number(session.runStartedAt) || 0,
        source: 'pc',
        mode: '',
        instruction: session.runInstruction || '',
        _eventAt: requestedAt || now,
        // 标记这条 run 来自会话行；下一份会话快照说它不在运行时就应立即清掉。
        _fromSession: true
      }
    } else {
      existing.sessionId = session.id
      if (session.runInstruction) existing.instruction = session.runInstruction
    }
  }
}

/**
 * 会话快照已经不带运行的会话，移除对应的本地 run。
 * 请求发出后才收到 run.started 的会话保留，避免旧快照把新任务抹掉。
 */
function reconcileSessionRuns(rows, requestedAt = 0) {
  const runningSessionIds = new Set()
  for (const session of rows) {
    if (session?.running) runningSessionIds.add(session.id)
  }
  for (const [runId, run] of Object.entries(store.activeRuns)) {
    if (!run) continue
    if (requestedAt && Number(run._eventAt) > requestedAt) continue
    if (!runningSessionIds.has(run.sessionId)) delete store.activeRuns[runId]
  }
}

function applySessions(list, options = {}) {
  if (!Array.isArray(list)) return
  const requestedAt = Number(options.requestedAt) || 0
  const normalized = dedupeSessions(list.map(normalizeSession))
  // 请求响应可能比事件晚到：本地在请求发出后又更新过待办、运行或计划时以本地为准。
  const localPlans = {}
  const localBatches = {}
  for (const session of store.sessions) {
    if (!session?.id) continue
    localPlans[session.id] = session.plan
    // 列表摘要不带分批计划，刷新后要从本地补回，否则面板会在下一次列表刷新时消失。
    if (session.batches && Array.isArray(session.batches.items)) {
      localBatches[session.id] = session.batches
    }
  }
  const rows = requestedAt
    ? mergeSessionsSnapshot(normalized, {
        requestedAt,
        activeRuns: store.activeRuns,
        todoCounts: store.todoCounts,
        todoFactsAt,
        runFactsAt,
        plans: localPlans,
        planFactsAt
      })
    : normalized
  adoptRunsFromSessions(rows, requestedAt)
  reconcileSessionRuns(rows, requestedAt)
  for (const row of rows) {
    if (!row.batches && localBatches[row.id]) row.batches = localBatches[row.id]
  }
  store.sessions = rows
  // 先补名字映射再缓存：cacheSessions 会把映射一起写盘，断网冷启动才不至于退回英文。
  rememberWorkspaceNames(rows)
  settleRunningWatch(rows, requestedAt)
  const found = rows.find((item) => item.id === store.currentSessionId)
  if (found) store.currentSession = found
  rebuildTodoCounts()
  cacheSessions()
}

// 最近打开过的会话记录缓存在内存里，返回同一个会话时可以立刻显示。
const historyCache = new Map()
const HISTORY_CACHE_SIZE = 6

function rememberHistory(sessionId, messages, nextBefore, session) {
  if (!sessionId) return
  const rows = Array.isArray(messages) ? messages : []
  historyCache.delete(sessionId)
  historyCache.set(sessionId, {
    messages: rows,
    nextBefore: nextBefore ?? null,
    session: session || null
  })
  while (historyCache.size > HISTORY_CACHE_SIZE) {
    historyCache.delete(historyCache.keys().next().value)
  }
  // 同时写入手机本地，断网或冷启动时仍能打开最近看过的会话。
  saveHistoryCache(storageDeviceId(), sessionId, rows.slice(-25), nextBefore, session)
}

function applyHistory(entry) {
  store.messages = entry.messages
  store.messageIds = {}
  for (const message of store.messages) {
    if (message?.id) store.messageIds[message.id] = true
  }
  store.historyBefore = entry.nextBefore
  if (entry.session) store.currentSession = entry.session
}

function applySessionUpdate(raw) {
  const session = normalizeSession(raw)
  if (!session || typeof session.id !== 'string') return
  const hasPlan = Boolean(
    raw && typeof raw === 'object' && Object.prototype.hasOwnProperty.call(raw, 'plan')
  )
  const hasBatches = Boolean(
    raw && typeof raw === 'object' && Object.prototype.hasOwnProperty.call(raw, 'batches')
  )
  const index = store.sessions.findIndex((item) => item.id === session.id)
  if (hasPlan) {
    planFactsAt[session.id] = Date.now()
  } else {
    // 部分接口（例如切换执行模式）只回传变更字段，不能因此把已有计划清掉。
    const previousPlan =
      index >= 0
        ? store.sessions[index]?.plan
        : store.currentSessionId === session.id
          ? store.currentSession?.plan
          : undefined
    if (previousPlan !== undefined) session.plan = previousPlan
  }
  if (!hasBatches) {
    // 会话列表摘要不带分批计划：刷新列表不能把手机已经看到的批次擦掉。
    const previousBatches =
      index >= 0
        ? store.sessions[index]?.batches
        : store.currentSessionId === session.id
          ? store.currentSession?.batches
          : undefined
    if (previousBatches !== undefined) session.batches = previousBatches
  }
  if (index >= 0) store.sessions[index] = session
  else store.sessions.unshift(session)
  if (store.currentSessionId === session.id) store.currentSession = session
  if (session.todoPendingCount !== undefined) {
    setTodoCount(session.id, session.todoPendingCount)
    todoFactsAt[session.id] = Date.now()
  }
  adoptRunsFromSessions([session])
}

function setSessionPaused(sessionId, paused) {
  const key = String(sessionId || '')
  if (!key) return
  const session = store.sessions.find((item) => item.id === key)
  if (session) session.paused = Boolean(paused)
  if (store.currentSessionId === key && store.currentSession) {
    store.currentSession.paused = Boolean(paused)
  }
}

function removeSession(sessionId) {
  store.sessions = store.sessions.filter((item) => item.id !== sessionId)
  historyCache.delete(sessionId)
  delete todoFactsAt[sessionId]
  delete runFactsAt[sessionId]
  delete planFactsAt[sessionId]
  for (const [runId, run] of Object.entries(store.activeRuns)) {
    if (run.sessionId === sessionId) delete store.activeRuns[runId]
  }
  if (store.currentSessionId === sessionId) {
    store.currentSessionId = ''
    store.currentSession = null
    store.messages = []
    store.messageIds = {}
    store.focusMessageId = ''
    store.historyNewer = false
    if (currentRoute() === 'pages/chat/index') {
      try {
        uni.reLaunch({ url: '/pages/sessions/index' })
      } catch {
        // ignore
      }
    }
  }
}

let streamBuffer = ''
let reasoningBuffer = ''
let streamTimer = null

function resetStream(runId = '') {
  clearTimeout(streamTimer)
  streamTimer = null
  streamBuffer = ''
  reasoningBuffer = ''
  store.streamRunId = runId
  store.streamText = ''
  store.streamReasoning = ''
}

function flushStream() {
  streamTimer = null
  if (streamBuffer) {
    store.streamText += streamBuffer
    streamBuffer = ''
  }
  if (reasoningBuffer) {
    store.streamReasoning += reasoningBuffer
    reasoningBuffer = ''
  }
}

function scheduleStreamFlush() {
  if (streamTimer) return
  streamTimer = setTimeout(flushStream, STREAM_FLUSH_MS)
}

function pushMessage(message) {
  if (!message || !message.id || store.messageIds[message.id]) return false
  store.messages.push(message)
  store.messageIds[message.id] = true
  return true
}

/** 记录一次运行；同一 runId 的后续事件只更新时间和会话。 */
function trackRun(event) {
  const runId = typeof event?.runId === 'string' ? event.runId : ''
  if (!runId) return null
  const now = Date.now()
  let run = store.activeRuns[runId]
  if (!run) {
    run = {
      runId,
      sessionId: typeof event.sessionId === 'string' ? event.sessionId : '',
      cwd: '',
      startedAt: now,
      source: 'pc',
      mode: '',
      instruction: '',
      _eventAt: now,
      _fromSession: false
    }
    store.activeRuns[runId] = run
  } else {
    run._eventAt = now
    run._fromSession = false
    if (typeof event.sessionId === 'string' && event.sessionId) run.sessionId = event.sessionId
  }
  if (event.sessionId) {
    runFactsAt[event.sessionId] = now
    watchRunning(event.sessionId, runId, now)
  }
  return run
}

function onRunStarted(event) {
  if (!event) return
  const sessionId = typeof event.sessionId === 'string' ? event.sessionId : ''
  const run = trackRun(event)
  if (!run) return
  if (event.mode) {
    const mode = normalizeApprovalMode(event.mode)
    run.mode = mode
    if (sessionId) {
      store.sessionModes[sessionId] = mode
      const session = store.sessions.find((item) => item.id === sessionId)
      if (session) session.approvalMode = mode
    }
  }
  if (sessionId) setSessionPaused(sessionId, false)

  if (sessionId && sessionId === store.currentSessionId) {
    resetStream(event.runId)
    if (store.pendingHistoryReload === sessionId) store.pendingHistoryReload = ''
    // 电脑端在 run.started 之前已经把用户消息写进会话；重新拉一页，
    // 排队任务开始执行时也能立即出现在对话里。
    void reloadHistory()
  }
  void refreshSessions(true)
}

/**
 * 记下当前步号。
 *
 * run 记录先由 trackRun 建立（run.started 通常先到）；事件乱序时也能补建一条，
 * 否则「第 N 步」会因为缺 run 而整段丢失。
 */
function onStepStarted(event) {
  const run = trackRun(event)
  if (!run) return
  const step = Number(event.step)
  if (Number.isFinite(step) && step > 0) run.step = Math.floor(step)
  // 本轮允许的上限（动态预算会边跑边涨）。只在大于已跑步数时记：
  // 没有预算的运行不会带这个字段，旧事件也不会，不能用 0 覆盖已有值。
  const limit = Number(event.limit)
  if (Number.isFinite(limit) && limit >= step) run.stepLimit = Math.floor(limit)
}

function onRunDelta(event, reasoning = false) {
  if (!event || typeof event.text !== 'string' || !event.text) return
  const runId = typeof event.runId === 'string' ? event.runId : ''
  if (!runId) return
  trackRun(event)
  if (store.currentSessionId !== event.sessionId) return
  if (store.streamRunId !== runId) resetStream(runId)
  if (reasoning) reasoningBuffer += event.text
  else streamBuffer += event.text
  scheduleStreamFlush()
}

function onToolCall(event) {
  if (!event?.call || typeof event.call !== 'object') return
  trackRun(event)
  if (!event.sessionId || event.sessionId !== store.currentSessionId) return
  if (store.streamRunId !== event.runId) resetStream(event.runId)
  // 工具调用先以临时消息进入执行过程；run 结束后 reloadHistory 会用
  // 电脑端持久化的完整消息替换掉这些临时行。
  pushMessage(
    normalizeMessage({
      id: `live-tool-${event.call.id}`,
      role: 'assistant',
      toolCalls: [event.call],
      createdAt: new Date().toISOString()
    })
  )
}

function onToolResult(event) {
  if (!event || typeof event.callId !== 'string' || !event.callId) return
  trackRun(event)
  if (!event.sessionId || event.sessionId !== store.currentSessionId) return
  if (store.streamRunId !== event.runId) resetStream(event.runId)
  const result = event.result && typeof event.result === 'object' ? event.result : {}
  const ok = result.ok !== false
  // 用户暂停/停止打断的调用不是失败：不标「已中断」的话，手机端会先弹一条
  // 红色「Run cancelled」，等电脑端把落盘记录回传才消失。
  const interrupted = result.interrupted === true
  const content = interrupted
    ? result.output
      ? `已中断：用户暂停了这一轮，工具没有执行完。已产生的输出：\n\n${result.output}`
      : '已中断：用户暂停了这一轮，工具没有执行完，也没有输出。'
    : ok
      ? String(result.output || '')
      : String(result.error || result.output || t("工具执行失败"))
  pushMessage(
    normalizeMessage({
      id: `live-result-${event.callId}`,
      role: 'tool',
      content,
      isError: !ok && !interrupted,
      ...(interrupted ? { interrupted: true } : {}),
      createdAt: new Date().toISOString()
    })
  )
}

function onApprovalRequired(event) {
  trackRun(event)
  const approval = normalizeApproval(event)
  if (!approval) return
  if (!store.permissions.some((item) => item.requestId === approval.requestId)) {
    store.permissions.push(approval)
    try {
      uni.vibrateShort?.()
    } catch {
      // ignore
    }
  }
}

function onApprovalResolved(event) {
  const requestId = String(event?.callId || '')
  if (!requestId) return
  // 手机上还挂着这张审批卡时，如果是超时或任务中断导致自动拒绝，卡片会
  // 「自己消失」。补一句原因，避免用户以为自己误触或网络丢了请求。
  const wasPending = store.permissions.some((item) => item.requestId === requestId)
  store.permissions = store.permissions.filter((item) => item.requestId !== requestId)
  delete store.respondingPermissions[requestId]
  if (wasPending && event.decidedBy === 'timeout') {
    toast(t('审批超时，已自动拒绝'))
  } else if (wasPending && event.decidedBy === 'interrupted') {
    toast(t('任务已中断，待审批操作已取消'))
  }
}

function finishRun(event) {
  const runId = event?.runId || ''
  const sessionId = event?.sessionId || ''
  // 结束事件已经到达，不再需要靠会话快照兜底判断。
  if (sessionId) unwatchRunning(sessionId, runId)
  // 用户没在看这个会话时留一个标记，回到列表能看出哪条任务已经结束。
  // 手动停止和主动暂停都不算「有新结果没看」。
  if (sessionId && !isViewingSession(sessionId)) {
    if (event?.type === 'run.failed') markSessionUnread(sessionId, 'failed')
    else if (
      event?.type === 'run.completed' &&
      event.status !== 'cancelled' &&
      event.status !== 'paused'
    ) {
      markSessionUnread(sessionId, 'done')
    }
  }
  if (runId) delete store.activeRuns[runId]
  store.sending = false
  store.stopBusy = false
  store.pauseBusy = false
  if (sessionId) {
    runFactsAt[sessionId] = Date.now()
    if (event.type === 'run.completed') {
      setSessionPaused(sessionId, event.status === 'paused')
    }
  }
  if (runId) {
    store.permissions = store.permissions.filter((item) => item.runId !== runId)
  }
  if (store.currentSessionId && (!sessionId || store.currentSessionId === sessionId)) {
    resetStream()
    if (store.pendingHistoryReload === store.currentSessionId) store.pendingHistoryReload = ''
    void reloadHistory()
  }
  void refreshSessions(true)
  void refreshQueue()
  void refreshPermissions()
}

function onRunCompleted(event) {
  finishRun(event)
  if (event?.status === 'cancelled') toast(t("任务已停止"))
  if (event?.status === 'max_steps') {
    toast(t("已达到单次任务的最大步数，可以继续发送指令接着做"), 'none', 3000)
  }
}

function onRunFailed(event) {
  const message = String(event?.message || t("运行失败")).slice(0, 4000)
  toast(message, 'none', 4000)
  if (!event?.sessionId || event.sessionId === store.currentSessionId) {
    resetStream()
    pushMessage({
      id: `error-${Date.now()}`,
      role: 'system',
      error: true,
      blocks: [{ type: 'text', text: message }],
      timestamp: new Date().toISOString()
    })
  }
  finishRun(event)
}

export function onEvent(event) {
  if (!event || typeof event.type !== 'string') return
  switch (event.type) {
    case 'run.started':
      onRunStarted(event)
      break
    // 步号：电脑端每进入新一轮工具循环就报一次。手机端只用来在等待行显示
    // 「第 N 步」，所以记在 run 上，不单独进消息流。
    case 'step.started':
      onStepStarted(event)
      break
    case 'message.delta':
      onRunDelta(event, false)
      break
    case 'reasoning.delta':
      onRunDelta(event, true)
      break
    case 'tool.call':
      onToolCall(event)
      break
    case 'tool.result':
      onToolResult(event)
      break
    case 'tool.approval_required':
      onApprovalRequired(event)
      break
    case 'tool.approval_resolved':
      onApprovalResolved(event)
      break
    // 上下文压缩只影响历史消息裁剪，用户无需即时反馈；弹吐司会打断正在进行的输入。
    // 桌面端（App.tsx）也是记在运行态 banner 里而非 toast，这里保持一致：静默处理。
    case 'context.compacted':
      break
    case 'run.completed':
      onRunCompleted(event)
      break
    case 'run.failed':
      onRunFailed(event)
      break
    case 'session.changed':
      if (event.sessionId) {
        // 计划更新跟着事件一起到，先本地生效；列表刷新只负责其它会话字段。
        if (event.plan !== undefined) applySessionPlan(event.sessionId, event.plan)
        void refreshSessions(true)
      }
      break
    // 分批计划：第几批开始/结束、失败、跳过都走这一条。面板只读，
    // 推进下一批是电脑端 BatchController 的事，这里不做任何请求。
    case 'batches.changed':
      if (event.sessionId) applySessionBatches(event.sessionId, event.batches)
      break
    case 'queue.changed':
      if (event.sessionId) applyQueue(event.sessionId, event.queue)
      break
    case 'todos.changed':
      if (event.sessionId) applyTodoEvent(event.sessionId, event.todos)
      break
    case 'scheduled.changed':
      if (event.sessionId) void loadScheduled(event.sessionId)
      // 首页的「全部定时」汇总条与弹层用的是跨会话缓存，改完要跟着更新。
      void loadAllScheduled()
      break
    case 'update.changed': {
      const state = normalizeDesktopUpdate(event.state)
      if (state) store.desktopUpdate = state
      break
    }
    case 'remote.changed':
      // 远程主机连上/断开或资源上报变了：打开过管理页才跟着重读，
      // 没打开过的手机不被多拉一次列表。
      if (Array.isArray(store.remoteHosts)) void loadRemotePilots().catch(() => {})
      break
    case 'notice':
      if (event.message) {
        // 电脑端标了 desktopOnly 的运行内部提示（如步数预算自动延展）不上手机；
        // 旧版电脑端可能仍会发过来，这里再挡一道（含按文案兜底），不弹吐司。
        if (isDesktopOnlyNotice(event)) break
        // 产品版电脑没有进化入口：进化类主题即使漏过电脑端也不入通知。
        if (!evolutionHostAvailable() && isEvolutionNoticeTopic(event.topic)) break
        toast(String(event.message), event.level === 'error' ? 'none' : 'none', 3000)
      }
      break
    case 'memory.changed':
      break
    case 'profile.changed':
    case 'evolution.changed':
      if (store.evolution && evolutionHostAvailable()) void refreshEvolution(true)
      break
    case 'evolve.changed':
      // 循环在电脑端跑，这里只重拉候选状态；没打开过这一块就不去拉。
      if (store.evolve && evolutionHostAvailable()) void refreshEvolve(true)
      break
    case 'settings.changed':
      if (event.settings && store.evolution) {
        store.evolution.autoEvolve = event.settings.autoEvolve === true
      }
      // 反思也会由电脑端定时或运行失败触发，跑完推一条 settings.changed；
      // 只有打开过反思面板才顺手刷新，避免每台手机都跟着拉一次报告。
      // 产品版电脑没有反思能力，连这一拉也省掉（面板本身不会挂载）。
      if (store.reflect && evolutionHostAvailable()) void loadReflect()
      break
    case 'workspace.changed':
      // 手机端新建个人源码工作区后，会话页要能马上看到它。
      void refreshSessions(true)
      break
    default:
      break
  }
}

/* ------------------------------------------------------------------ */
/* 请求                                                                */
/* ------------------------------------------------------------------ */

export function request(method, params, timeout) {
  if (!client) return Promise.reject(new Error(t("尚未连接电脑")))
  // 产品版电脑不挂载自进化处理器：所有进化类请求在这里统一早退。面板虽然已经按
  // `capabilities.evolution` 隐藏，但深链打开的进化页、旧页面栈和后台轮询仍可能
  // 摸到这些动作函数，打到电脑端只会换回「不支持该操作」，读起来像手机端坏了。
  if (isEvolutionMethod(method) && !evolutionHostAvailable()) {
    return Promise.reject(new Error(t("这台电脑是产品版，没有自进化功能")))
  }
  return client.request(method, params, timeout)
}

/** 电脑端不认识 update.* 时的两种错误文案（未知方法 / 未接更新器）。 */
function unsupportedDesktopUpdate(error) {
  const message = error instanceof Error ? error.message : String(error || '')
  return (
    message.includes('不支持该操作') ||
    message.includes('不支持手机控制更新')
  )
}

/** 电脑端更新：旧版电脑端不认识这些操作时静默忽略，不影响其它功能。 */
export async function refreshDesktopUpdate() {
  if (!client?.isConnected()) return null
  try {
    const data = await client.request('update.state')
    const state = normalizeDesktopUpdate(data?.state)
    if (state) store.desktopUpdate = state
    store.desktopUpdateSupported = true
    return state
  } catch (error) {
    // 网络抖动的失败不能误判成「版本不支持」，只认明确的协议错误。
    if (unsupportedDesktopUpdate(error)) store.desktopUpdateSupported = false
    return null
  }
}

export async function checkDesktopUpdate() {
  try {
    const data = await request('update.check', {}, 30_000)
    const state = normalizeDesktopUpdate(data?.state)
    if (state) store.desktopUpdate = state
    store.desktopUpdateSupported = true
    return state
  } catch (error) {
    if (unsupportedDesktopUpdate(error)) store.desktopUpdateSupported = false
    throw error
  }
}

export async function downloadDesktopUpdate() {
  const data = await request('update.download', {}, 20_000)
  const state = normalizeDesktopUpdate(data?.state)
  if (state) store.desktopUpdate = state
  return state
}

/**
 * 立即安装。返回 `{ ok, state }`：有任务在跑时新版电脑端不再报错，
 * 而是回 `ok:false` + 已排定的状态（`installWhenIdle`），所以调用方
 * 必须看返回值，否则会提示成「正在安装」。
 */
export async function installDesktopUpdate() {
  const data = await request('update.install', {}, 30_000)
  const state = normalizeDesktopUpdate(data?.state)
  if (state) store.desktopUpdate = state
  return { ok: data?.ok !== false, state }
}

/**
 * 空闲重启：现在空闲就立即安装，有任务在跑就排到它们全部结束之后。
 * 返回电脑确认后的状态（带 `installWhenIdle`），只有旧版电脑才会抛错。
 */
export async function installDesktopUpdateWhenIdle() {
  const data = await request('update.installIdle', {}, 30_000)
  const state = normalizeDesktopUpdate(data?.state)
  if (state) store.desktopUpdate = state
  return state
}

/** 取消已排定的空闲重启；安装包留在「已下载」，随时可以手动安装。 */
export async function cancelDesktopIdleInstall() {
  const data = await request('update.cancelIdle', {}, 30_000)
  const state = normalizeDesktopUpdate(data?.state)
  if (state) store.desktopUpdate = state
  return state
}

/* ------------------------------------------------------------------ */
/* 自进化                                                              */
/* ------------------------------------------------------------------ */

/** 电脑端不认识 evolution.* 时的错误文案（旧版 / 未接自进化适配器）。 */
function unsupportedEvolution(error) {
  const message = error instanceof Error ? error.message : String(error || '')
  return message.includes('不支持该操作') || message.includes('不支持手机控制自进化')
}

/**
 * 这台电脑是否提供自进化。
 *
 * 产品版电脑的 `device.info` 会报 `capabilities.evolution = false`：进化页、
 * 会话与设置里的入口、通知面板里的进化项全部隐藏。`null`（还没握手）
 * 按「可能提供」处理，否则每次开场都会先闪一下。
 */
export function evolutionHostAvailable() {
  return store.evolutionHost !== false
}

/** 当前自进化面板对应的工作区；优先用户手选，其次当前会话。 */
export function evolutionWorkspacePath() {
  return (
    store.evolutionWorkspace ||
    store.currentSession?.workspacePath ||
    store.sessions[0]?.workspacePath ||
    store.roots[0] ||
    ''
  )
}

/**
 * 读取一个工作区的自进化快照。手机只拿面板需要的字段；完整运行记录、
 * 记忆和会话正文都留在电脑端。
 */
export async function refreshEvolution(force = false) {
  if (!client?.isConnected()) return null
  // 产品版电脑没有自进化：不发请求，也不把「不支持」当成错误提示。
  if (!evolutionHostAvailable()) {
    store.evolution = null
    store.evolutionError = ''
    return null
  }
  const path = evolutionWorkspacePath()
  if (!path) {
    store.evolution = null
    store.evolutionError = ''
    return null
  }
  if (!force && store.evolution && store.evolution.workspacePath === path) {
    return store.evolution
  }
  if (evolutionRefreshPromise && evolutionRefreshPath === path) {
    return evolutionRefreshPromise
  }
  // 切换工作区时先等旧请求结束，避免旧响应覆盖新工作区的快照。
  if (evolutionRefreshPromise) await evolutionRefreshPromise
  if (evolutionWorkspacePath() !== path) return refreshEvolution(force)
  store.evolutionLoading = true
  const promise = (async () => {
    try {
      const data = await request('evolution.state', { workspacePath: path }, LONG_TIMEOUT)
      if (evolutionWorkspacePath() !== path) return null
      if (data && typeof data === 'object' && data.workspacePath) {
        store.evolution = data
        store.evolutionSupported = true
        store.evolutionError = ''
        return data
      }
      return null
    } catch (error) {
      if (evolutionWorkspacePath() !== path) return null
      if (unsupportedEvolution(error)) {
        store.evolutionSupported = false
        store.evolutionError = ''
      } else {
        store.evolutionError =
          error instanceof Error ? error.message : String(error || t("读取失败"))
      }
      return null
    } finally {
      if (evolutionRefreshPromise === promise) {
        store.evolutionLoading = false
        evolutionRefreshPromise = null
        evolutionRefreshPath = ''
      }
    }
  })()
  evolutionRefreshPromise = promise
  evolutionRefreshPath = path
  return promise
}

/** 切换要查看的工作区；快照立即清空，避免短暂显示上一项目的数据。 */
export function setEvolutionWorkspace(path) {
  const next = String(path || '')
  if (next === store.evolutionWorkspace) return refreshEvolution(true)
  store.evolutionWorkspace = next
  store.evolution = null
  store.evolutionError = ''
  return refreshEvolution(true)
}

/** 个人源码状态：版本、官方更新合并与贡献包。 */
export async function loadEvolutionPersonal(force = false) {
  if (!client?.isConnected()) return null
  // 产品版电脑没有自进化：请求省下，也不把「电脑端不支持」记成错误提示。
  if (!evolutionHostAvailable()) {
    store.evolutionPersonal = null
    store.evolutionPersonalError = ''
    return null
  }
  if (!force && store.evolutionPersonal) return store.evolutionPersonal
  const seq = ++evolutionPersonalSeq
  store.evolutionPersonalLoading = true
  try {
    const data = await request('evolution.personal', {}, LONG_TIMEOUT)
    if (seq !== evolutionPersonalSeq) return null
    if (data && data.state) {
      store.evolutionPersonal = data.state
      store.evolutionPersonalHasKey = data.hasKey === true
      store.evolutionPersonalBusy = data.busy || null
      store.evolutionPersonalError = ''
      store.evolutionSupported = true
      return data.state
    }
    return null
  } catch (error) {
    if (seq !== evolutionPersonalSeq) return null
    if (unsupportedEvolution(error)) {
      store.evolutionSupported = false
      store.evolutionPersonalError = ''
    } else {
      store.evolutionPersonalError =
        error instanceof Error ? error.message : String(error || t("读取失败"))
    }
    return null
  } finally {
    if (seq === evolutionPersonalSeq) store.evolutionPersonalLoading = false
  }
}

/** 执行一个自进化操作；长任务在电脑端后台跑，通过事件推送状态。 */
export async function evolutionAction(action, params = {}) {
  const name = String(action || '')
  if (!name) throw new Error(t("缺少操作名称"))
  const slow =
    name === 'review' ||
    name === 'personalSubmit' ||
    name === 'personalUpgradeValidate'
  const medium =
    name === 'propose' ||
    name === 'personalSave' ||
    name === 'personalUpgradePlan' ||
    name === 'personalUpgradeApply'
  store.evolutionAction = name
  try {
    const data = await request(
      'evolution.action',
      { action: name, ...params },
      slow ? 300_000 : medium ? 120_000 : LONG_TIMEOUT
    )
    store.evolutionSupported = true
    if (name === 'auto' && store.evolution) {
      store.evolution.autoEvolve = params.value === true
    }
    return data
  } catch (error) {
    if (unsupportedEvolution(error)) store.evolutionSupported = false
    throw error
  } finally {
    store.evolutionAction = ''
  }
}

/* ------------------------------------------------------------------ */
/* 自愈（失败 → 提案 → 确认 → 修复会话）                              */
/* ------------------------------------------------------------------ */

// 记录只在失败后才有，平时是一次空数组；同样不做缓存，避免手机看到已被电脑
// 处理过的旧提案。确认后修复会话跑在电脑上，手机只负责把结果读回列表。
const SELF_HEAL_TIMEOUT = 20_000
let selfHealPromise = null

/** 电脑端不认识 selfHeal.* 时（旧版本）返回 true，页面据此收起整个面板。 */
function unsupportedSelfHeal(error) {
  const message = error instanceof Error ? error.message : String(error || '')
  return message.includes('不支持该操作') || message.includes('不支持手机查看自愈')
}

function offlineSelfHeal() {
  store.selfHeal = null
  store.selfHealSupported = null
  store.selfHealError = ''
  return null
}

function applySelfHealRecords(data) {
  const records = Array.isArray(data?.records) ? data.records : null
  if (!records) {
    store.selfHealError = t('电脑端返回的数据不完整。')
    return null
  }
  store.selfHeal = records
  store.selfHealSupported = true
  store.selfHealError = ''
  return records
}

export async function loadSelfHeal() {
  if (!client?.isConnected()) return offlineSelfHeal()
  if (selfHealPromise) return selfHealPromise
  store.selfHealLoading = true
  const promise = (async () => {
    try {
      return applySelfHealRecords(await request('selfHeal.list', {}, SELF_HEAL_TIMEOUT))
    } catch (error) {
      if (unsupportedSelfHeal(error)) {
        store.selfHealSupported = false
        store.selfHealError = ''
      } else {
        store.selfHealError =
          error instanceof Error ? error.message : String(error || t('读取失败'))
      }
      return null
    } finally {
      store.selfHealLoading = false
      selfHealPromise = null
    }
  })()
  selfHealPromise = promise
  return promise
}

/** 确认（开修复会话）或忽略一条提案。 */
export async function resolveSelfHeal(id, action) {
  if (!client?.isConnected()) throw new Error(t('尚未连接电脑'))
  const method = action === 'decline' ? 'selfHeal.decline' : 'selfHeal.confirm'
  store.selfHealAction = id
  try {
    await request(method, { id }, SELF_HEAL_TIMEOUT)
    return await loadSelfHeal()
  } finally {
    store.selfHealAction = ''
  }
}

export async function clearSelfHeal() {
  if (!client?.isConnected()) throw new Error(t('尚未连接电脑'))
  store.selfHealAction = 'clear'
  try {
    await request('selfHeal.clear', {}, SELF_HEAL_TIMEOUT)
    store.selfHeal = []
    return []
  } finally {
    store.selfHealAction = ''
  }
}

/* ------------------------------------------------------------------ */
/* 电脑端空闲重启（与更新安装解耦）                                    */
/* ------------------------------------------------------------------ */

/** 电脑端 `app.*` 状态 -> 手机端使用的字段；旧电脑端不带字段时给保守默认值。 */
export function normalizeAppRestartState(state) {
  if (!state || typeof state !== 'object') return null
  const runs = Number(state.activeRuns)
  return {
    activeRuns: Number.isFinite(runs) ? Math.max(0, Math.floor(runs)) : null,
    restartWhenIdle: state.restartWhenIdle === true,
    message: String(state.message || ''),
    at: state.at || null
  }
}

/** 电脑端不认识 app.* 时（旧版本）返回 true。 */
function unsupportedAppRestart(error) {
  const message = error instanceof Error ? error.message : String(error || '')
  return message.includes('不支持该操作') || message.includes('不支持从手机重启')
}

/** 读一次电脑端的重启状态；旧版本或未连接时返回 null，不打扰界面。 */
export async function loadAppRestartState() {
  if (!client?.isConnected()) return null
  try {
    const data = await request('app.state', {}, 20_000)
    const state = normalizeAppRestartState(data?.state)
    if (state) store.appRestart = state
    return state
  } catch (error) {
    if (unsupportedAppRestart(error)) store.appRestart = null
    return null
  }
}

/** 排定重启：现在没任务就立即重启，有任务就等全部结束后电脑自己重启。 */
export async function restartDesktopWhenIdle() {
  store.appRestartBusy = true
  try {
    const data = await request('app.restartWhenIdle', {}, 30_000)
    const state = normalizeAppRestartState(data?.state)
    if (state) store.appRestart = state
    return { ok: data?.ok !== false, state }
  } finally {
    store.appRestartBusy = false
  }
}

/** 取消已排定的空闲重启。 */
export async function cancelDesktopRestartWhenIdle() {
  store.appRestartBusy = true
  try {
    const data = await request('app.cancelRestartWhenIdle', {}, 30_000)
    const state = normalizeAppRestartState(data?.state)
    if (state) store.appRestart = state
    return state
  } finally {
    store.appRestartBusy = false
  }
}

/* ------------------------------------------------------------------ */
/* 超级 Pilot（电脑故障时的应急修复）                                  */
/* ------------------------------------------------------------------ */

const SUPER_TIMEOUT = 30_000

/** 电脑端不认识 super.* 时（旧版本）返回 true。 */
function unsupportedSuperPilot(error) {
  const message = error instanceof Error ? error.message : String(error || '')
  return message.includes('不支持该操作') || message.includes('不支持从手机使用超级 Pilot')
}

function offlineSuperPilot() {
  store.superStatus = null
  store.superMessages = []
  store.superSupported = null
  store.superError = ''
  return null
}

async function loadSuperMessages() {
  try {
    const data = await request('super.messages', {}, SUPER_TIMEOUT)
    store.superMessages = Array.isArray(data?.messages) ? data.messages : []
  } catch {
    // 历史消息读不到不影响状态显示。
  }
}

/** 读超级 Pilot 的状态与最近消息；旧电脑端把 superSupported 置 false。 */
export async function loadSuperPilot() {
  if (!client?.isConnected()) return offlineSuperPilot()
  store.superLoading = true
  try {
    const data = await request('super.status', {}, SUPER_TIMEOUT)
    const status = data?.status
    if (!status || typeof status !== 'object') {
      store.superError = t('电脑端返回的数据不完整。')
      return null
    }
    store.superStatus = status
    store.superSupported = true
    store.superError = ''
    await loadSuperMessages()
    return status
  } catch (error) {
    if (unsupportedSuperPilot(error)) {
      store.superSupported = false
      store.superError = ''
    } else {
      store.superError = error instanceof Error ? error.message : String(error || t('读取失败'))
    }
    return null
  } finally {
    store.superLoading = false
  }
}

/** 给超级 Pilot 发一条指令。 */
export async function sendSuperPilot(prompt) {
  const text = String(prompt || '').trim()
  if (!text) throw new Error(t('指令为空'))
  store.superBusy = 'send'
  try {
    const result = await request('super.send', { prompt: text }, 60_000)
    if (result && result.ok === false) {
      throw new Error(result.error || t('发送失败'))
    }
    await loadSuperPilot()
    return result
  } finally {
    store.superBusy = ''
  }
}

/** 取消超级 Pilot 正在跑的这一轮。 */
export async function cancelSuperPilot() {
  store.superBusy = 'cancel'
  try {
    await request('super.cancel', {}, SUPER_TIMEOUT)
    await loadSuperPilot()
  } finally {
    store.superBusy = ''
  }
}

/** 新开一个应急会话：上一轮卡死时用。 */
export async function resetSuperPilot() {
  store.superBusy = 'reset'
  try {
    const result = await request('super.reset', {}, 60_000)
    await loadSuperPilot()
    return result
  } finally {
    store.superBusy = ''
  }
}

/** 一键抢救：放开卡住的审批与运行，不动业务数据。 */
export async function rescueSuperPilot() {
  store.superBusy = 'rescue'
  try {
    const data = await request('super.rescue', {}, 60_000)
    await loadSuperPilot()
    return data?.result || null
  } finally {
    store.superBusy = ''
  }
}

/* ------------------------------------------------------------------ */
/* 观察者（只读简报 + 问答）                                           */
/* ------------------------------------------------------------------ */

const OBSERVER_SCOPES = ['run', 'session', 'workspace']

/** 观察者范围只认这三种；其余一律按「最新任务」处理，与电脑端一致。 */
export function normalizeObserverScope(raw) {
  const value = typeof raw === 'string' ? raw.trim() : ''
  return OBSERVER_SCOPES.includes(value) ? value : 'run'
}

/** 旧版电脑端不认识 observer.* 时用「不支持该操作」回绝。 */
function unsupportedObserver(error) {
  const message = error instanceof Error ? error.message : String(error || '')
  return message.includes('不支持该操作')
}

function observerParams(sessionId, scope, workspacePath) {
  const params = { scope: normalizeObserverScope(scope) }
  if (sessionId) params.sessionId = String(sessionId)
  const path = typeof workspacePath === 'string' ? workspacePath.trim() : ''
  if (path) params.workspacePath = path
  return params
}

/** 读一份观察者简报快照；简报不会自动更新，要新内容就再调一次。 */
export async function loadObserverBrief(sessionId, scope = store.observerScope, workspacePath = '') {
  const nextScope = normalizeObserverScope(scope)
  store.observerScope = nextScope
  if (!client?.isConnected()) {
    store.observerBrief = null
    store.observerSupported = null
    store.observerError = ''
    return null
  }
  store.observerLoading = true
  try {
    const data = await request('observer.brief', observerParams(sessionId, nextScope, workspacePath), LONG_TIMEOUT)
    const brief = data?.brief
    store.observerBrief = brief && typeof brief === 'object' ? brief : null
    store.observerSupported = true
    store.observerError = ''
    return store.observerBrief
  } catch (error) {
    if (unsupportedObserver(error)) {
      store.observerSupported = false
      store.observerError = ''
    } else {
      store.observerError = error instanceof Error ? error.message : String(error || t('读取失败'))
    }
    return null
  } finally {
    store.observerLoading = false
  }
}

/** 就着简报问一个问题：回答只引用材料，不写进主会话。 */
export async function askObserver(question, sessionId, scope = store.observerScope, workspacePath = '') {
  const text = String(question || '').trim()
  if (!text) throw new Error(t('请输入要问的问题'))
  const entry = {
    id: `observer-qa-${Date.now()}-${store.observerAsked.length}`,
    question: text,
    pending: true,
    answer: '',
    model: '',
    error: ''
  }
  store.observerAsked = [...store.observerAsked, entry]
  store.observerAsking = true
  try {
    const data = await request(
      'observer.ask',
      { ...observerParams(sessionId, scope, workspacePath), question: text },
      LONG_TIMEOUT
    )
    const answer = String(data?.answer || '').trim()
    if (!answer) throw new Error(t('观察者没有返回内容，请再问一次'))
    entry.pending = false
    entry.answer = answer
    entry.model = typeof data?.model === 'string' ? data.model : ''
    return entry
  } catch (error) {
    entry.pending = false
    entry.error = error instanceof Error ? error.message : String(error || t('提问失败'))
    throw error
  } finally {
    store.observerAsking = false
  }
}

/** 离开会话时清掉问答记录，避免把上一个会话的问答带过去。 */
export function clearObserverAsked() {
  store.observerAsked = []
  store.observerAsking = false
}

/* ------------------------------------------------------------------ */
/* 自升级循环（evolve-loop.mjs）                                      */
/* ------------------------------------------------------------------ */

/**
 * 与「自我进化」不是一件事：那一块是提示词/策略层的周期，
 * 这一块是仓库里真的改代码 → 题库判强弱 → 合并 → 发版。
 * 循环在电脑端后台跑（一轮可能几十分钟），手机只读状态和点按钮。
 */
const EVOLVE_TIMEOUT = 60_000
let evolveRefreshPromise = null

export async function refreshEvolve(force = false) {
  if (!client?.isConnected()) return null
  if (!evolutionHostAvailable()) return null
  if (!force && store.evolve) return store.evolve
  if (evolveRefreshPromise) return evolveRefreshPromise
  store.evolveLoading = true
  const promise = (async () => {
    try {
      const data = await request('evolve.state', {}, EVOLVE_TIMEOUT)
      store.evolve = data && typeof data === 'object' ? data : null
      store.evolveSupported = true
      store.evolveError = ''
      return store.evolve
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error || '')
      // 旧版电脑端根本没有 evolve.* 操作：那是「该升级电脑端」，
      // 与「这台电脑没源码树」要分开说，否则用户会去重装。
      if (message.includes('不支持该操作')) {
        store.evolveSupported = false
        store.evolveError = ''
      } else {
        store.evolveError = message || t('读取失败')
      }
      return null
    } finally {
      store.evolveLoading = false
      evolveRefreshPromise = null
    }
  })()
  evolveRefreshPromise = promise
  return promise
}

/**
 * 触发一个自升级动作。
 *
 * start / publish 在电脑端后台跑，请求立即返回，进度靠 evolve.changed 推 lastRun.tail；
 * merge / revert / clean 是 git 秒级操作，返回退出码，非 0 直接抛给页面显示原因。
 */
export async function evolveAction(action, params = {}) {
  const name = String(action || '')
  if (!name) throw new Error(t('缺少操作名称'))
  store.evolveBusy = name
  try {
    const data = await request('evolve.action', { action: name, ...params }, EVOLVE_TIMEOUT)
    store.evolveSupported = true
    if (data && typeof data.code === 'number' && data.code !== 0) {
      throw new Error(data.output || t('电脑端执行失败'))
    }
    await refreshEvolve(true)
    return data
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error || '')
    if (message.includes('不支持该操作')) store.evolveSupported = false
    throw error
  } finally {
    store.evolveBusy = ''
  }
}

/* ------------------------------------------------------------------ */
/* 反思（自问）                                                        */
/* ------------------------------------------------------------------ */

// 反思设置就是一份 store 快照，读一次几毫秒；不做缓存反而避免手机显示陈旧开关。
const REFLECT_TIMEOUT = 20_000
let reflectPromise = null

/** 电脑端不认识 reflect.* 时（旧版本）返回 true，页面据此收起整个面板。 */
function unsupportedReflect(error) {
  const message = error instanceof Error ? error.message : String(error || '')
  return (
    message.includes('不支持该操作') ||
    message.includes('不支持手机控制反思') ||
    // request() 在产品版对整组自进化请求的早退文案：这是能力差异，不是读取失败。
    message.includes('没有自进化功能')
  )
}

function offlineReflect() {
  store.reflect = null
  store.reflectSupported = null
  store.reflectError = ''
  store.reflectReport = null
  return null
}

export async function loadReflect() {
  if (!client?.isConnected()) return offlineReflect()
  if (reflectPromise) return reflectPromise
  store.reflectLoading = true
  const promise = (async () => {
    try {
      const data = await request('reflect.state', {}, REFLECT_TIMEOUT)
      if (data && typeof data === 'object' && data.settings) {
        store.reflect = data
        store.reflectSupported = true
        store.reflectError = ''
        return data
      }
      store.reflectError = t('电脑端返回的数据不完整。')
      return null
    } catch (error) {
      if (unsupportedReflect(error)) {
        store.reflectSupported = false
        store.reflectError = ''
      } else {
        store.reflectError =
          error instanceof Error ? error.message : String(error || t('读取失败'))
      }
      return null
    } finally {
      store.reflectLoading = false
      reflectPromise = null
    }
  })()
  reflectPromise = promise
  return promise
}

/**
 * 保存反思设置。字段名与电脑端 `SettingsUpdate` 一致（`enabled`/`emailTo`…），
 * 授权码留空表示保留原值，不传或传 null 才清除。
 */
export async function saveReflectSettings(patch) {
  if (!client?.isConnected()) throw new Error(t('尚未连接电脑'))
  store.reflectAction = 'saving'
  try {
    const data = await request('reflect.settings', { settings: patch }, REFLECT_TIMEOUT)
    if (data && typeof data === 'object' && data.settings) {
      store.reflect = data
      store.reflectSupported = true
      store.reflectError = ''
      return data
    }
    return null
  } finally {
    store.reflectAction = ''
  }
}

/** 手动触发一次反思。电脑端后台跑几十秒，结果通过 settings.changed 推回来。 */
export async function runReflectNow() {
  if (!client?.isConnected()) throw new Error(t('尚未连接电脑'))
  store.reflectAction = 'running'
  try {
    const data = await request('reflect.now', {}, REFLECT_TIMEOUT)
    if (data?.state?.settings) store.reflect = data.state
    return data
  } finally {
    store.reflectAction = ''
  }
}

/** 发一封测试邮件，返回 { ok, error }。失败不抛，交给页面显示具体原因。 */
export async function sendReflectTestMail(to) {
  if (!client?.isConnected()) throw new Error(t('尚未连接电脑'))
  store.reflectAction = 'mail'
  try {
    const data = await request('reflect.mail.test', { to }, 60_000)
    return { ok: data?.ok === true, error: data?.error || '' }
  } finally {
    store.reflectAction = ''
  }
}

export async function clearReflectReports() {
  if (!client?.isConnected()) throw new Error(t('尚未连接电脑'))
  store.reflectAction = 'clearing'
  try {
    const data = await request('reflect.reports.clear', {}, REFLECT_TIMEOUT)
    if (data && typeof data === 'object' && data.settings) store.reflect = data
    store.reflectReport = null
    return data
  } finally {
    store.reflectAction = ''
  }
}

/** 报告详情：列表只带概要，点开才取发现与依据正文。 */
export async function loadReflectReport(reportId) {
  const id = String(reportId || '')
  if (!id) return null
  if (!client?.isConnected()) return null
  store.reflectReportLoading = true
  try {
    const data = await request('reflect.report', { reportId: id }, REFLECT_TIMEOUT)
    store.reflectReport = data?.report || null
    return store.reflectReport
  } finally {
    store.reflectReportLoading = false
  }
}

export function closeReflectReport() {
  store.reflectReport = null
}

/**
 * 标记一条结论的处理状态：`open` / `done`（已处理）/ `dismissed`（不打算做）。
 *
 * 电脑端已有同一份状态字段，手机端以前只能看不能改；现在在详情页就地标记，
 * 两次读写存的是同一条记录，因此以服务端回包为准重写详情。
 */
export async function setReflectFindingStatus(reportId, findingId, status) {
  const id = String(reportId || '')
  const finding = String(findingId || '')
  if (!id || !finding) throw new Error(t('缺少结论标识'))
  if (!client?.isConnected()) throw new Error(t('尚未连接电脑'))
  const data = await request(
    'reflect.finding',
    { reportId: id, findingId: finding, status },
    REFLECT_TIMEOUT
  )
  const report = data?.report || null
  // 只有正在看的那一份被改时才覆盖详情，避免把别的报告显示到当前弹层里。
  if (report && (store.reflectReport?.id === report.id || !store.reflectReport)) {
    store.reflectReport = report
  }
  return report
}

export async function refreshSessions(force = false) {
  if (!client?.isConnected() || store.loadingSessions) return false
  if (!force && store.sessions.length > 0) return true
  store.loadingSessions = true
  const requestedAt = Date.now()
  try {
    const data = await client.request('sessions.list')
    applySessions(data?.sessions || [], { requestedAt })
    if (Array.isArray(data?.workspaces)) {
      applyWorkspaceList(data.workspaces)
      applyWorkspaceRoots(data)
      cacheSessions()
    }
    return true
  } catch {
    return false
  } finally {
    store.loadingSessions = false
  }
}

export async function refreshQueue() {
  const sessionId = store.currentSessionId
  if (!client?.isConnected() || !sessionId) return
  try {
    // 只取队列，不要正文：带上 messages:false 后新电脑端只读元数据分片，旧电脑端会忽略这个参数。
    const data = await client.request('sessions.get', { sessionId, limit: 1, messages: false })
    if (data?.session) applyQueue(sessionId, data.session.queue)
  } catch {
    // ignore
  }
}

function applyQueue(sessionId, queue) {
  const key = String(sessionId || '')
  if (!key) return
  const rows = normalizeQueue(key, queue)
  const session = store.sessions.find((item) => item.id === key)
  if (session) session.queueCount = rows.length
  if (key === store.currentSessionId) store.queue = rows
}

async function refreshPermissions() {
  if (!client?.isConnected()) return
  try {
    const data = await client.request('approvals.list')
    const rows = (Array.isArray(data?.approvals) ? data.approvals : [])
      .map(normalizeApproval)
      .filter(Boolean)
    store.permissions = rows
    for (const requestId of Object.keys(store.respondingPermissions)) {
      if (!rows.some((item) => item.requestId === requestId)) {
        delete store.respondingPermissions[requestId]
      }
    }
  } catch {
    // ignore
  }
}

async function refreshAgentInfo() {
  if (!client?.isConnected()) return
  try {
    const data = await client.request('device.info')
    // 手机本地改过连接名称时以本地名称为准，电脑自报的名字只作兜底。
    if (typeof data?.deviceName === 'string' && data.deviceName && !store.pairing?.alias) {
      store.deviceName = data.deviceName
    }
    store.agentVersion = typeof data?.appVersion === 'string' ? data.appVersion : ''
    // 产品版电脑关掉了整套自进化：能力位只在那里由电脑端明确报出。
    // 读不到（旧版电脑端没有该字段）与「没开」要分开：只认明确的 false。
    if (data && typeof data === 'object' && data.capabilities) {
      store.evolutionHost = data.capabilities.evolution !== false
    }
  } catch {
    // ignore
  }
  // 旧版电脑端没有 update.state，失败时静默保留「—」。
  void refreshDesktopUpdate()
}

/** 当前会话的完整快照：消息、队列、待办、审批和运行状态一次带回。 */
function applySessionSnapshot(data, sessionId) {
  const session = normalizeSession(data?.session)
  if (!session) return null
  store.currentSession = session
  applySessionUpdate(session)
  if (Array.isArray(session.queue)) applyQueue(sessionId, session.queue)
  if (Array.isArray(session.todos)) applyTodoRows(sessionId, session.todos)
  if (Array.isArray(data?.pendingApprovals)) {
    const rows = data.pendingApprovals.map(normalizeApproval).filter(Boolean)
    // 保留其它会话的审批卡片，只替换当前会话的部分。
    store.permissions = [
      ...store.permissions.filter((item) => item.sessionId !== sessionId),
      ...rows
    ]
  }
  const activeRun = data?.activeRun
  if (activeRun && typeof activeRun.runId === 'string') {
    const now = Date.now()
    store.activeRuns[activeRun.runId] = {
      ...(store.activeRuns[activeRun.runId] || {}),
      runId: activeRun.runId,
      sessionId,
      cwd: session.cwd || '',
      startedAt: toMillis(activeRun.startedAt) || now,
      source: 'pc',
      mode: session.approvalMode,
      instruction: session.runInstruction || '',
      _eventAt: now,
      _fromSession: false
    }
    runFactsAt[sessionId] = now
    watchRunning(sessionId, activeRun.runId, now)
  }
  return session
}

let refreshAllPromise = null
let evolutionRefreshPromise = null
let evolutionRefreshPath = ''
let evolutionPersonalSeq = 0
let lastRefreshAllAt = 0

/**
 * 刷新全部状态。连上连接、电脑端 relay.ready 事件等会几乎同时触发，
 * 这里做一次去重 + 1 秒内的合并，避免同一时刻发两套请求把手机排队堵住。
 */
export function refreshAll() {
  if (refreshAllPromise) return refreshAllPromise
  if (Date.now() - lastRefreshAllAt < 1000) return Promise.resolve()
  lastRefreshAllAt = Date.now()
  // 先把断网时暂存的待办补发，再拉列表，避免手机上的待办被服务端结果覆盖。
  const run = (async () => {
    await syncOfflineTodos()
    await Promise.all([
      refreshAgentInfo(),
      refreshSessions(true),
      refreshQueue(),
      refreshPermissions(),
      // 首页「全部定时任务」的汇总条：顺手取一次跨会话清单，失败不影响其它对账。
      loadAllScheduled()
    ])
    await loadTodos()
  })().finally(() => {
    // 切换电脑时会重置 refreshAllPromise；只在仍是自己时清空，避免把新请求的锁清掉。
    if (refreshAllPromise === run) refreshAllPromise = null
  })
  refreshAllPromise = run
  return run
}

/**
 * 轻量对账：只补运行状态、会话列表和当前会话待办。
 * 中继事件偶尔会丢（例如 App 刚从后台恢复），定期跑一次即可自动恢复。
 */
function refreshLiveState() {
  if (refreshAllPromise) return refreshAllPromise
  if (liveRefreshPromise) return liveRefreshPromise
  if (!client?.isConnected() || !store.agentOnline) return Promise.resolve()
  const run = Promise.all([
    refreshSessions(true),
    refreshQueue(),
    store.currentSessionId ? loadTodos(store.currentSessionId) : Promise.resolve()
  ])
    // 对账后如果电脑端的消息数比本地这一页多，说明收尾事件可能丢了，立刻补一页尾部。
    .then(() => syncSessionTail())
    .finally(() => {
      if (liveRefreshPromise === run) liveRefreshPromise = null
    })
  liveRefreshPromise = run
  return run
}

/**
 * 前台探活：App 从后台回来时 WebSocket 可能已经变成「假在线」，
 * 发一个短超时 ping；失败就重连，成功后立即对账一次。
 */
function probeConnection() {
  if (foregroundProbe) return foregroundProbe
  const active = client
  if (!active?.isConnected()) return Promise.resolve()
  const run = active
    .request('ping', {}, FOREGROUND_PROBE_TIMEOUT)
    .then(() => refreshLiveState())
    .catch(() => {
      // 探活只负责刷新数据，不在这里拆连接：电脑忙、弱网或中继抖动都可能
      // 让一次 5 秒 ping 超时，直接把仍然健康的套接字重连，用户看到的就是
      // 「每次回到前台都重建连接」。真正的失效交给心跳判断：连续两次心跳
      // 没有回帧才收尾重连。
    })
    .finally(() => {
      if (foregroundProbe === run) foregroundProbe = null
    })
  foregroundProbe = run
  return run
}

function startForegroundSync() {
  if (foregroundTimer) return
  foregroundTimer = setInterval(() => {
    if (!foreground || !client?.isConnected() || !store.agentOnline) return
    void refreshLiveState()
  }, FOREGROUND_SYNC_MS)
}

function stopForegroundSync() {
  if (!foregroundTimer) return
  clearInterval(foregroundTimer)
  foregroundTimer = null
}

export async function refreshRoots() {
  if (!client?.isConnected()) return
  try {
    const data = await client.request('workspaces.list')
    applyWorkspaceList(data?.workspaces)
    applyWorkspaceRoots(data)
  } catch (error) {
    toast(error?.message || t("读取工作目录失败"), 'none', 3000)
  }
}

/**
 * 电脑端工作区列表 → 路径列表 + 「路径 → 电脑端显示名」。
 *
 * 只保留有路径的项；名称为空的（旧电脑端）不写映射，调用方自然回退到目录名。
 */
function applyWorkspaceList(workspaces) {
  if (!Array.isArray(workspaces)) return
  const paths = []
  const names = {}
  for (const workspace of workspaces) {
    const path = String(workspace?.path || '')
    if (!path) continue
    // 任务目录（TASK-*）是主工作区下的子工作区：不能当成独立工作区列进选择器 /
    // 项目列表，否则每建一个任务就多出一个工作区。会话分组会按 parentWorkspacePath
    // 归到主工作区名下，这里只需要主工作区本身。
    if (workspace?.parentPath) continue
    paths.push(path)
    const name = String(workspace?.name || '').trim()
    if (name) names[workspacePathKey(path)] = name
  }
  store.roots = paths
  // 合并而不是整体替换：会话自带的名字（rememberWorkspaceNames 补进来的）可能覆盖到
  // 列表里没有的目录，整体替换会让那些目录又退回英文目录末段。同名路径照旧以这里的
  // 最新名字为准，改过名的工作区不会留着旧名。
  store.workspaceNames = { ...store.workspaceNames, ...names }
}

/**
 * 会话自带的「工作区名」也记进映射。
 *
 * workspaces.list 列的是电脑端全部已登记工作区，但会话可能属于刚登记、还没进这份
 * 列表的目录（例如手机端刚建过任务的应用工作区）。这时会话本身带着 workspaceName，
 * 按路径记下来，会话列表分组、文件页、参照项目列表都能显示电脑端的中文名。
 */
function rememberWorkspaceNames(rows) {
  for (const row of rows) {
    const path = String(row?.workspacePath || row?.cwd || '')
    const name = String(row?.workspaceName || '').trim()
    if (!path || !name) continue
    const key = workspacePathKey(path)
    if (!key || store.workspaceNames[key] === name) continue
    store.workspaceNames = { ...store.workspaceNames, [key]: name }
  }
}

/** 某个工作区路径在电脑端的显示名；拿不到时返回空串，由调用方回退。 */
export function workspaceNameOf(path) {
  const key = workspacePathKey(path)
  if (!key) return ''
  return store.workspaceNames[key] || ''
}

function applyWorkspaceRoots(data) {
  if (!data || !Array.isArray(data.roots)) return
  store.workspaceRoots = data.roots.filter((root) => typeof root === 'string' && root)
  // 默认工作区必须是已打开的工作区之一，否则（电脑端刚删掉它）宁可回退到选择器。
  store.defaultWorkspacePath = resolveDefaultWorkspace(store.roots, data.defaultWorkspacePath)
}

/**
 * 列出授权目录下某个子目录里的文件夹，path 为空表示根目录。
 * 只返回文件夹，手机可以逐层进入，选任意层级的子文件夹作为工作区。
 */
export async function browseWorkspaceFolders(root, path = '') {
  if (!root) throw new Error(t("请选择创建位置"))
  const data = await request('workspaces.browse', { root, path: String(path || '') })
  return {
    directory: typeof data?.directory === 'string' ? data.directory : '',
    parent: typeof data?.parent === 'string' ? data.parent : '',
    entries: Array.isArray(data?.entries)
      ? data.entries
          .filter((entry) => entry && typeof entry.name === 'string')
          .map((entry) => ({ name: entry.name, path: String(entry.path || entry.name) }))
      : [],
    truncated: Boolean(data?.truncated)
  }
}

/**
 * 把授权目录里已有的子文件夹注册为工作区（不改变电脑端当前选中的工作区）。
 */
export async function openWorkspaceFolder(root, path) {
  if (!root) throw new Error(t("请选择创建位置"))
  const target = String(path || '').trim()
  if (!target) throw new Error(t("请选择一个文件夹"))
  const workspace = await request('workspaces.open', { root, path: target })
  await refreshRoots()
  return workspace
}

/**
 * 让电脑端在授权目录里新建一个子文件夹并注册为工作区。
 * path 是当前浏览到的子目录（可为空），name 是单层文件夹名；
 * 电脑端会校验授权范围。
 */
export async function createWorkspace(root, name, path = '') {
  const directory = String(name || '').trim()
  if (!directory) throw new Error(t("请输入工作区名称"))
  if (!root) throw new Error(t("请选择创建位置"))
  const workspace = await request('workspaces.create', {
    root,
    name: directory,
    path: String(path || '')
  })
  await refreshRoots()
  return workspace
}

export async function reloadHistory() {
  const sessionId = store.currentSessionId
  if (!sessionId) return
  // 重新加载最新一页，之前的会话记录定位窗口不再适用。
  store.focusMessageId = ''
  store.historyNewer = false
  if (!client?.isConnected()) {
    // 断网时只读本地缓存，不清空已经显示的内容。
    if (!store.messages.length) {
      const cached = loadHistoryCache(storageDeviceId(), sessionId)
      if (cached) {
        applyHistory(cached)
      } else {
        store.messages = [
          {
            id: `offline-${sessionId}`,
            role: 'system',
            blocks: [
              {
                type: 'text',
                text: t("当前离线，这台手机上还没有这个会话的缓存。联网后会自动加载。")
              }
            ]
          }
        ]
        store.messageIds = {}
        store.historyBefore = null
      }
    }
    store.historyLoading = false
    return
  }
  const token = ++store.historyToken
  store.historyLoading = true
  // 刚进入会话时先用内存里的上一次记录占位，网络回来后再替换。
  if (store.messages.length === 0) {
    const cached = historyCache.get(sessionId)
    if (cached) applyHistory(cached)
  }
  try {
    // 首屏也要一页正文：不传 conversation 时电脑端按原始消息条数切页，而一段会话里
    // 绝大多数是工具调用与工具结果（实测正文占 1% 上下），25 条原始消息过滤后常常
    // 只剩 0–1 条对话——打开会话看起来就像「只加载了一条」。带上 conversation 后
    // 一页是 25 条问答，电脑端还会把最新一轮的执行步骤接在后面。
    const data = await client.request('sessions.get', {
      sessionId,
      limit: HISTORY_PAGE_SIZE,
      conversation: true
    })
    if (token !== store.historyToken || store.currentSessionId !== sessionId) return
    const messages = (Array.isArray(data?.session?.messages) ? data.session.messages : [])
      .map(normalizeMessage)
      .filter(Boolean)
    store.messages = messages
    store.messageIds = {}
    for (const message of messages) {
      if (message?.id) store.messageIds[message.id] = true
    }
    const session = applySessionSnapshot(data, sessionId)
    store.historyBefore = data?.hasMore && messages.length ? messages[0].id : null
    // 记下这一页对应的电脑端消息总数，供 syncSessionTail 判断尾部是否过期。
    // 电脑端没报计数时置 0，宁可不补也不要每个对账周期重拉一遍。
    store.tailCount = Number(data?.session?.messageCount) || 0
    rememberHistory(sessionId, messages, store.historyBefore, session)
  } catch (error) {
    if (token !== store.historyToken) return
    // 已经用缓存铺过内容时不要把界面清空，只提示刷新失败。
    if (store.messages.length > 0) {
      toast(t("刷新会话记录失败：{v1}", { v1: error?.message || error }), 'none', 3000)
      return
    }
    store.messages = [
      {
        id: `error-${Date.now()}`,
        role: 'system',
        error: true,
        blocks: [{ type: 'text', text: t("加载会话记录失败：{v1}", { v1: error?.message || error }) }]
      }
    ]
    store.messageIds = {}
  } finally {
    if (token === store.historyToken) store.historyLoading = false
  }
}

/**
 * 选中会话（同步完成），历史记录由页面自行加载。
 * 会话页点开时可以先跳转、再加载，用户不用盯着列表等网络。
 */
export function selectSession(sessionId) {
  if (!sessionId) return
  const same = store.currentSessionId === sessionId
  // 打开会话即视为已查看，完成标记立刻消失。
  clearSessionUnread(sessionId)
  store.currentSessionId = sessionId
  store.currentSession = store.sessions.find((item) => item.id === sessionId) || {
    id: sessionId,
    title: t("会话")
  }
  store.newChat = null
  store.pendingHistoryReload = ''
  if (!same) {
    store.messages = []
    store.messageIds = {}
    store.historyBefore = null
    store.tailCount = 0
    tailFallbackAt = 0
    store.focusMessageId = ''
    store.historyNewer = false
    store.todos = []
    store.todosSessionId = ''
    store.scheduled = []
    store.scheduledSessionId = ''
    resetStream()
    // 先显示这台手机上次缓存的正文，网络回来后再由 reloadHistory 覆盖。
    const cachedHistory = loadHistoryCache(storageDeviceId(), sessionId)
    if (cachedHistory) applyHistory(cachedHistory)
  }
  void loadTodos(sessionId)
  void loadScheduled(sessionId)
}

export async function openSession(sessionId) {
  if (!sessionId) return
  selectSession(sessionId)
  await reloadHistory()
}

/**
 * 从会话记录打开某条历史消息：请求以命中项为中心的一页，
 * 更早的消息继续用「加载更早」补齐，更新的消息用「回到最新」回到末尾。
 */
export async function openSessionAt(sessionId, messageId) {
  if (!sessionId) return
  const focusId = String(messageId || '')
  selectSession(sessionId)
  store.historyNewer = false
  store.focusMessageId = focusId
  if (!focusId) {
    await reloadHistory()
    return
  }

  if (!client?.isConnected()) {
    // 离线时只能在缓存里定位；缓存没有这一页就保持普通历史视图。
    if (!store.messages.length) {
      const cached = loadHistoryCache(storageDeviceId(), sessionId)
      if (cached) applyHistory(cached)
    }
    if (!store.messages.some((message) => message?.id === focusId)) {
      store.focusMessageId = ''
    }
    return
  }

  const token = ++store.historyToken
  store.historyLoading = true
  try {
    const data = await client.request('sessions.get', {
      sessionId,
      around: focusId,
      limit: HISTORY_PAGE_SIZE
    })
    if (token !== store.historyToken || store.currentSessionId !== sessionId) return
    const messages = (Array.isArray(data?.session?.messages) ? data.session.messages : [])
      .map(normalizeMessage)
      .filter(Boolean)
    if (!messages.some((message) => message?.id === focusId)) {
      // 电脑端找不到这条消息（例如已被上下文压缩），退回最新一页。
      store.focusMessageId = ''
      await reloadHistory()
      return
    }
    store.messages = messages
    store.messageIds = {}
    for (const message of messages) {
      if (message?.id) store.messageIds[message.id] = true
    }
    const session = applySessionSnapshot(data, sessionId)
    store.historyBefore = data?.hasMore && messages.length ? messages[0].id : null
    store.historyNewer = data?.hasNewer === true
    rememberHistory(sessionId, messages, store.historyBefore, session)
  } catch (error) {
    toast(t("定位历史消息失败：{v1}", { v1: error?.message || error }), 'none', 3000)
    store.focusMessageId = ''
    await reloadHistory()
  } finally {
    if (token === store.historyToken) store.historyLoading = false
  }
}

/** 从会话记录定位窗口回到最新一页。 */
export async function backToLatest() {
  if (!store.currentSessionId) return
  await reloadHistory()
}

/**
 * 补齐会话尾部：中继丢帧、App 切到后台、局域网/中继切换都可能让
 * run.completed 收不到，此时手机会停在上一页，最后一轮问答看起来「消失」，
 * 而会话记录每次都是重新请求，所以仍然能看到。
 * 用电脑端会话列表里的 messageCount 和上次拉取时的计数比较，只有确实多了消息
 * 才重新拉一页，避免每次前台对账都重复传输整页历史。
 */
export function syncSessionTail() {
  const sessionId = store.currentSessionId
  const listed = sessionId ? store.sessions.find((item) => item.id === sessionId) : null
  const decision = decideTailSync({
    connected: Boolean(client?.isConnected()),
    agentOnline: store.agentOnline,
    sessionId,
    loading: store.historyLoading,
    focusMessageId: store.focusMessageId,
    historyNewer: store.historyNewer,
    running:
      store.currentSession?.running === true ||
      listed?.running === true ||
      Boolean(sessionId && runForSession(sessionId)),
    remoteCount: Math.max(
      Number(listed?.messageCount) || 0,
      Number(store.currentSession?.messageCount) || 0
    ),
    knownCount: store.tailCount,
    streaming: Boolean(store.streamText || store.streamReasoning),
    fallbackAt: tailFallbackAt,
    now: Date.now(),
    last: store.messages.length ? store.messages[store.messages.length - 1] : null
  })
  if (!decision.sync || !sessionId) return Promise.resolve()
  if (decision.fallback) tailFallbackAt = Date.now()
  // 运行已经结束：清掉可能残留的流式占位，否则界面会一直停在「执行中…」。
  if (store.streamText || store.streamReasoning || store.streamRunId) resetStream()
  return reloadHistory()
}

/**
 * 会话记录检索。
 * 联网时用电脑端的全量检索；电脑离线时退回本机缓存，结果里带上 source。
 */
export async function searchKnowledge(query, options = {}) {
  const needle = String(query || '').trim()
  if (!needle) return { hits: [], source: 'none' }
  const limit = Math.max(1, Math.min(120, Math.round(Number(options.limit) || 60)))
  const filter = options.filter && typeof options.filter === 'object' ? options.filter : {}
  const online = Boolean(client?.isConnected()) && store.agentOnline
  if (online) {
    try {
      const data = await client.request('sessions.search', {
        query: needle,
        limit,
        ...(filter.workspacePath ? { workspacePath: filter.workspacePath } : {}),
        ...(filter.sessionId ? { sessionId: filter.sessionId } : {}),
        ...(filter.role ? { role: filter.role } : {}),
        ...(filter.since ? { since: filter.since } : {})
      })
      return {
        hits: Array.isArray(data?.hits) ? data.hits : [],
        source: 'pc'
      }
    } catch {
      // 旧版电脑端可能还没有 sessions.search，继续用本机缓存。
    }
  }
  return {
    hits: searchLocalKnowledge(store.sessions, loadHistoryCacheAll(storageDeviceId()), needle, {
      limit,
      filter
    }),
    source: 'cache'
  }
}

const KNOWLEDGE_PAGE_SIZE = 25
const KNOWLEDGE_MAX_PAGES = 20
const KNOWLEDGE_MESSAGE_CACHE_SIZE = 6
// 旧版电脑端没有 sessions.knowledge 时，分页拉下来的会话正文按会话缓存，
// 搜索时直接复用，避免每输入一个字就把整段会话重新拉一遍。
const knowledgeMessageCache = new Map()

function stripKnowledgeImages(message) {
  // 会话记录只需要知道这条消息带过图片，不把 base64 正文留在内存里。
  const blocks = Array.isArray(message.blocks) ? message.blocks : []
  return {
    id: message.id,
    role: message.role,
    createdAt: message.createdAt,
    timestamp: message.createdAt || '',
    blocks: blocks.map((block) =>
      block && block.type === 'image' ? { type: 'image' } : block
    )
  }
}

async function loadKnowledgeMessages(sessionId) {
  const session = store.sessions.find((item) => item.id === sessionId) || null
  const stamp = String((session && (session.lastModified || session.updatedAt)) || '')
  const cached = knowledgeMessageCache.get(sessionId)
  if (stamp && cached && cached.stamp === stamp) return cached
  let messages = []
  let before = ''
  let truncated = false
  for (let page = 0; page < KNOWLEDGE_MAX_PAGES; page += 1) {
    const data = await client.request('sessions.get', {
      sessionId,
      limit: KNOWLEDGE_PAGE_SIZE,
      ...(before ? { before } : {})
    }, RESOURCE_FALLBACK_TIMEOUT)
    const normalized = (Array.isArray(data?.session?.messages) ? data.session.messages : [])
      .map(normalizeMessage)
      .filter(Boolean)
    const raw = normalized.map(conversationOnly).filter(Boolean).map(stripKnowledgeImages)
    messages = [...raw, ...messages]
    if (!data?.hasMore || normalized.length === 0) break
    // 下一页以原始消息里的最早一条为锚点：工具消息被过滤掉也不影响分页。
    const nextBefore = normalized[0] && normalized[0].id
    if (!nextBefore || nextBefore === before) break
    before = nextBefore
    if (page === KNOWLEDGE_MAX_PAGES - 1) truncated = true
  }
  const entry = { messages, truncated, stamp }
  knowledgeMessageCache.delete(sessionId)
  knowledgeMessageCache.set(sessionId, entry)
  while (knowledgeMessageCache.size > KNOWLEDGE_MESSAGE_CACHE_SIZE) {
    knowledgeMessageCache.delete(knowledgeMessageCache.keys().next().value)
  }
  return entry
}

/**
 * 读取某个会话的会话记录：电脑端把整段会话整理成「我的指令 → Pilot 回复」返回；
 * 旧版电脑端没有 sessions.knowledge 时分页拉取会话正文本地整理；
 * 电脑离线时用本机缓存的会话正文整理。
 */
export async function loadSessionKnowledge(sessionId, options = {}) {
  const id = String(sessionId || store.currentSessionId || '')
  if (!id) return { pairs: [], total: 0, hasMore: false, source: 'none' }
  const query = String(options.query || '').trim()
  const limit = Math.max(1, Math.min(200, Math.round(Number(options.limit) || 60)))
  const deviceId = storageDeviceId()
  const online = Boolean(client?.isConnected()) && store.agentOnline
  if (online) {
    try {
      const data = await client.request('sessions.knowledge', {
        sessionId: id,
        limit,
        ...(query ? { query } : {})
      }, RESOURCE_TIMEOUT)
      if (Array.isArray(data?.pairs)) {
        const result = {
          pairs: data.pairs,
          total: Number(data.total) || data.pairs.length,
          hasMore: data.hasMore === true,
          source: 'pc'
        }
        // 只有完整列表值得缓存；搜索结果只覆盖本次展示。
        if (!query) saveKnowledgeCache(deviceId, id, result)
        return result
      }
    } catch {
      // 旧版电脑端可能还没有 sessions.knowledge，改用分页读取。
    }
    try {
      const entry = await loadKnowledgeMessages(id)
      const all = filterKnowledgePairs(buildKnowledgePairs(entry.messages), query)
      const pairs = all.slice(-limit)
      const result = {
        pairs,
        total: all.length,
        hasMore: entry.truncated === true || all.length > pairs.length,
        source: 'pc'
      }
      if (!query) saveKnowledgeCache(deviceId, id, result)
      return result
    } catch {
      // 分页也失败时退回本机缓存。
    }
  }
  // 电脑端整理好的会话记录比本地历史缓存完整，优先使用。
  const knowledge = loadKnowledgeCache(deviceId, id)
  if (knowledge && knowledge.pairs.length) {
    const matched = filterKnowledgePairs(knowledge.pairs, query)
    const pairs = matched.slice(-limit)
    return {
      pairs,
      total: query ? matched.length : knowledge.total || knowledge.pairs.length,
      // 缓存本来就可能只覆盖最近若干条；搜索时也要说明更早内容没有缓存。
      hasMore: knowledge.hasMore || matched.length > pairs.length,
      source: 'cache'
    }
  }
  const cached = loadHistoryCacheAll(deviceId)
  const entry = cached && typeof cached === 'object' ? cached[id] : null
  const cachedMessages = entry && Array.isArray(entry.messages) ? entry.messages : []
  const liveMessages =
    store.currentSessionId === id && Array.isArray(store.messages) ? store.messages : []
  const messages = cachedMessages.length >= liveMessages.length ? cachedMessages : liveMessages
  const all = filterKnowledgePairs(buildKnowledgePairs(messages), query)
  const pairs = all.slice(-limit)
  return {
    pairs,
    total: all.length,
    hasMore: all.length > pairs.length,
    source: 'cache'
  }
}

/**
 * 中继连着不等于电脑端在线：电脑端 Pilot 退出后中继仍会保持会话。
 * 资源类请求都按这个口径判断，避免「有连接但读不到内容」。
 */
export function isAgentOnline() {
  return Boolean(client?.isConnected()) && store.agentOnline
}

/**
 * 读取某个会话里出现过的链接（任务卡片上的「链接」预览）。
 *
 * 只读会话正文，不访问网络：电脑端返回它整理好的列表；旧版电脑端没有
 * `sessions.links`、或电脑离线时，依次退回 `sessions.get` 的正文与手机缓存正文。
 */
export async function loadSessionLinks(sessionId, options = {}) {
  const id = String(sessionId || store.currentSessionId || '')
  if (!id) return { links: [], total: 0, hasMore: false, source: 'none' }
  const limit = Math.max(1, Math.min(SESSION_LINK_LIMIT, Math.round(Number(options.limit)) || SESSION_LINK_LIMIT))
  const online = isAgentOnline()
  let remote = null
  if (online) {
    try {
      const data = await client.request('sessions.links', { sessionId: id, limit }, RESOURCE_TIMEOUT)
      if (Array.isArray(data?.links)) {
        const links = normalizeSessionLinks(data.links, limit)
        const total = Number(data.total) || links.length
        // 「还有更多」按电脑端给出的总数与本次上限比较：用 links.length 比较会在
        // 有条目被过滤时误报成「只显示最近 0 条」。
        remote = { links, total, hasMore: data.hasMore === true || total > limit, source: 'pc' }
        // 电脑端正文还没加载时它会返回空表（旧会话/刚重启），
        // 这时先别把它当结论：本地还有缓存正文就先用着。
        if (links.length > 0) return remote
      }
    } catch {
      // 旧版电脑端没有这个方法，或这中间断线：下面用正文自己整理。
    }
    // 兜底①：`sessions.get` 是最早就有的方法，旧版电脑端也能拿到正文。
    // 没有这一步，电脑端版本稍旧的人点「链接」永远是一片空。
    try {
      const data = await client.request('sessions.get', { sessionId: id, limit: 300 }, RESOURCE_FALLBACK_TIMEOUT)
      const messages = Array.isArray(data?.session?.messages) ? data.session.messages : []
      const links = extractSessionLinks(messages, limit)
      if (links.length > 0) {
        return { links, total: links.length, hasMore: false, source: 'pc' }
      }
    } catch {
      // 会话不存在或断线：继续走缓存。
    }
  }
  const liveMessages =
    store.currentSessionId === id && Array.isArray(store.messages) ? store.messages : []
  const cachedAll = loadHistoryCacheAll(storageDeviceId())
  const entry = cachedAll && typeof cachedAll === 'object' ? cachedAll[id] : null
  const cachedMessages = entry && Array.isArray(entry.messages) ? entry.messages : []
  const messages = cachedMessages.length >= liveMessages.length ? cachedMessages : liveMessages
  const links = extractSessionLinks(messages, limit)
  if (links.length === 0 && remote) return remote
  return { links, total: links.length, hasMore: false, source: 'cache' }
}

/**
 * 只读本机缓存，立即返回这个会话里出现过的链接。
 *
 * 页面先用它上一次屏幕，再在后台等电脑端结果：中继假在线时（`sessions.links`
 * 和 `sessions.get` 都要等到超时）用户不必对着空列表干等十几秒。
 */
export function cachedSessionLinks(sessionId, options = {}) {
  const id = String(sessionId || store.currentSessionId || '')
  if (!id) return []
  const limit = Math.max(1, Math.min(SESSION_LINK_LIMIT, Math.round(Number(options.limit)) || SESSION_LINK_LIMIT))
  const liveMessages =
    store.currentSessionId === id && Array.isArray(store.messages) ? store.messages : []
  const cachedAll = loadHistoryCacheAll(storageDeviceId())
  const entry = cachedAll && typeof cachedAll === 'object' ? cachedAll[id] : null
  const cachedMessages = entry && Array.isArray(entry.messages) ? entry.messages : []
  const messages = cachedMessages.length >= liveMessages.length ? cachedMessages : liveMessages
  return extractSessionLinks(messages, limit)
}

/**
 * 读取这个任务的工作区在一次运行里会拿到哪些工具。
 *
 * 工具清单只在电脑端成立（取决于 shell 模式、学习策略、MCP 开关和工作区里
 * 自写的工具），手机本地无法可靠重建，所以电脑离线时返回空列表由页面提示。
 */
export async function loadSessionTools(sessionId, options = {}) {
  const id = String(sessionId || store.currentSessionId || '')
  if (!id) return { tools: [], total: 0, hasMore: false, mcpEnabled: false, source: 'none' }
  const limit = Math.max(
    1,
    Math.min(SESSION_TOOL_LIMIT, Math.round(Number(options.limit)) || SESSION_TOOL_LIMIT)
  )
  const online = Boolean(client?.isConnected()) && store.agentOnline
  if (!online) return { tools: [], total: 0, hasMore: false, mcpEnabled: false, source: 'offline' }
  try {
    const data = await client.request('sessions.tools', { sessionId: id, limit }, RESOURCE_FALLBACK_TIMEOUT)
    const tools = normalizeSessionTools(data?.tools, limit)
    const total = Number(data?.total) || tools.length
    return {
      tools,
      total,
      hasMore: data?.hasMore === true || total > tools.length,
      mcpEnabled: data?.mcpEnabled === true,
      source: 'pc'
    }
  } catch (error) {
    // 旧版电脑端没有 sessions.tools：明确告诉用户需要升级，而不是空列表装死。
    const message = String(error?.message || '')
    const unsupported = /unknown method|unsupported|not found|方法不存在|不支持/i.test(message)
    return {
      tools: [],
      total: 0,
      hasMore: false,
      mcpEnabled: false,
      source: unsupported ? 'unsupported' : 'error',
      message
    }
  }
}

/**
 * 更早的消息只保留会话正文（文字与图片），
 * 思考过程、工具调用和工具结果不再带进来，避免历史分页把执行过程越堆越多。
 */
function conversationOnly(message) {
  if (!message || typeof message !== 'object') return null
  const blocks = Array.isArray(message.blocks)
    ? message.blocks.filter(
        (block) => block && (block.type === 'text' || block.type === 'image')
      )
    : []
  if (!blocks.length) return null
  return { ...message, blocks }
}

export async function loadEarlier() {
  if (store.historyLoading || !store.historyBefore || !store.currentSessionId) return
  const sessionId = store.currentSessionId
  const token = store.historyToken
  store.historyLoading = true
  try {
    // 一页「加载更早」必须落回一页真正的问答正文。
    // 电脑端认 conversation 参数时一页就是 25 条正文；旧版电脑端会忽略它、
    // 仍返回 25 条原始消息（其中绝大多数是工具调用与工具结果），过滤后常常
    // 一条正文都没有，所以这一次点击里继续往前补页。
    let before = store.historyBefore
    let rows = []
    let nextBefore = null
    for (let round = 0; ; round += 1) {
      const data = await request('sessions.get', {
        sessionId,
        before,
        limit: HISTORY_PAGE_SIZE,
        conversation: true
      })
      if (token !== store.historyToken || store.currentSessionId !== sessionId) return
      const raw = (Array.isArray(data?.session?.messages) ? data.session.messages : [])
        .map(normalizeMessage)
        .filter(Boolean)
      const pageRows = raw.map(conversationOnly).filter(Boolean)
      rows = [...pageRows, ...rows]
      const hasMore = data?.hasMore === true
      nextBefore = hasMore && raw.length ? raw[0].id : null
      if (!nextBefore) break
      if (!earlierContinue({
        round,
        received: raw.length,
        conversationCount: pageRows.length,
        hasMore
      })) {
        break
      }
      before = nextBefore
    }
    const fresh = rows.filter((message) => message?.id && !store.messageIds[message.id])
    store.messages = [...fresh, ...store.messages]
    for (const message of fresh) store.messageIds[message.id] = true
    store.historyBefore = nextBefore
    rememberHistory(sessionId, store.messages, store.historyBefore, store.currentSession || null)
  } catch (error) {
    toast(error?.message || t("加载更早消息失败"), 'none', 3000)
  } finally {
    store.historyLoading = false
  }
}

/* ------------------------------------------------------------------ */
/* 连接与配对                                                          */
/* ------------------------------------------------------------------ */

function isActiveDevice(deviceId) {
  return Boolean(deviceId) && store.pairing?.deviceId === deviceId
}

/** 某台电脑的配对对象：活着的连接那份最权威，它记着收发序号。 */
function pairingOfDevice(deviceId) {
  const id = String(deviceId || '')
  if (!id) return null
  const live = clients.get(id)
  if (live?.pairing) return live.pairing
  if (store.pairing?.deviceId === id) return store.pairing
  return store.pairings.find((item) => item.deviceId === id) || null
}

/**
 * 为某台电脑取连接：已有就复用，没有才新建。
 *
 * 每个 deviceId 只允许一个 RelayClient——收发序号记在配对对象上，
 * 两个实例各写各的会把序号写乱，电脑端会当成重复帧丢掉。
 */
function ensureClient(pairing) {
  if (!pairing?.deviceId) return null
  const existing = clients.get(pairing.deviceId)
  if (existing && !existing.stopped) return existing
  if (existing) clients.delete(pairing.deviceId)
  const live = existing?.pairing || pairingOfDevice(pairing.deviceId) || pairing
  const created = new RelayClient(live, buildClientHandlers(live.deviceId))
  clients.set(live.deviceId, created)
  return created
}

/** 列表项优先用活着的连接那份配对对象，别让存储里的旧快照顶掉序号进度。 */
function withLivePairings(items) {
  return (items || []).map((item) => clients.get(item?.deviceId)?.pairing || item)
}

/**
 * 单个连接的处理器。多台同时在线时，只有当前这台能改界面状态：
 * 会话、运行进度、审批、待办都是按「当前电脑」存的一份，别的电脑推进来就会串台。
 */
function buildClientHandlers(deviceId) {
  return {
    onState(info) {
      store.deviceStates[deviceId] = info.state
      if (!isActiveDevice(deviceId)) return
      handleState(info)
    },
    onWelcome(frame) {
      // 后台那台电脑：只记下它自报的名称，界面与数据仍旧是当前这台。
      const owner = pairingOfDevice(deviceId)
      if (owner && frame.deviceName && owner.deviceName !== frame.deviceName) {
        owner.deviceName = frame.deviceName
        savePairing(owner)
      }
      if (!isActiveDevice(deviceId)) return
      // 本地改名优先；电脑端自报的名字只补空位，不会覆盖用户改过的名称。
      store.deviceName =
        store.pairing?.alias || frame.deviceName || store.pairing?.deviceName || t("我的电脑")
      store.agentOnline = true
      store.serverError = ''
      void refreshAll()
      if (store.currentSessionId) {
        // 重连后保持会话记录定位：仍在原来那条命中消息附近，而不是跳回末尾。
        if (store.focusMessageId) {
          void openSessionAt(store.currentSessionId, store.focusMessageId)
        } else {
          void reloadHistory()
        }
      }
    },
    onEvent(event) {
      if (isActiveDevice(deviceId)) onEvent(event)
    },
    onServerError(message) {
      if (isActiveDevice(deviceId)) store.serverError = message
    },
    onFatal(kind, message) {
      if (kind === 'replaced') {
        if (isActiveDevice(deviceId)) {
          store.connectionMessage = t("这个配对正在另一处使用，请稍后重试")
        }
        return
      }
      if (isActiveDevice(deviceId)) {
        handlePairingLost(message)
        return
      }
      dropPairingInBackground(deviceId, message)
    }
  }
}

/** 后台那台电脑的配对失效（被解除、过期、鉴权失败）：只清它，当前这台不受影响。 */
function dropPairingInBackground(deviceId, message) {
  stopClientFor(deviceId)
  if (deviceId) {
    removePairing(deviceId)
    clearSessionsCache(deviceId)
    clearOfflineCache(deviceId)
  }
  store.pairings = store.pairings.filter((item) => item.deviceId !== deviceId)
  if (message) toast(message)
}

function handleState(info) {
  store.connectionState = info.state
  if (info.message) store.connectionMessage = info.message
  if (info.state === 'connected') {
    store.connectionMessage = ''
    store.connectionTransport = info.transport === 'lan' ? 'lan' : 'relay'
    // Pilot 的电脑端就是 WebSocket 服务本身：连接成功即代表电脑在线。
    store.agentOnline = true
  } else {
    store.agentOnline = false
    store.connectionTransport = ''
  }
  if (info.state === 'expired' || info.state === 'auth' || info.state === 'revoked') {
    store.serverError = info.message || ''
  }
}

/** 只停某一台电脑的连接；其它电脑保持在线。 */
function stopClientFor(deviceId) {
  const id = String(deviceId || '')
  if (!id) return
  const target = clients.get(id)
  clients.delete(id)
  delete store.deviceStates[id]
  if (client && (!target || client === target)) client = null
  try {
    target?.stop()
  } catch {
    // ignore
  }
}

/** 停掉全部连接：解除最后一台电脑、配对丢失且没有可切换的目标时用。 */
function stopAllClients() {
  for (const id of [...clients.keys()]) stopClientFor(id)
  const orphan = client
  client = null
  try {
    orphan?.stop()
  } catch {
    // ignore
  }
  // 后台掉线且配对已失效时没有可重连的对象，不必继续持有唤醒锁。
  if (!foreground) releaseLinkKeepAlive()
}

/** 清空当前电脑的会话/运行状态；切换电脑时保留配对列表。 */
function resetSessionState() {
  historyCache.clear()
  resetStream()
  lastSessionsCacheSaveAt = 0
  // 刚切到另一台电脑：清掉上一次刷新的合并窗口，否则新连接的首次刷新
  // 可能被 1 秒去重直接吞掉，列表会一直空着。
  lastRefreshAllAt = 0
  refreshAllPromise = null
  liveRefreshPromise = null
  foregroundProbe = null
  for (const key of Object.keys(todoFactsAt)) delete todoFactsAt[key]
  for (const key of Object.keys(runFactsAt)) delete runFactsAt[key]
  for (const key of Object.keys(planFactsAt)) delete planFactsAt[key]
  store.sessions = []
  store.roots = []
  // 上一台电脑的工作区名称不能留给下一台，否则同名目录会显示别人的中文名。
  store.workspaceNames = {}
  // 断开后不再声称知道电脑端的默认工作区，否则下次连接会先落到旧目录。
  store.defaultWorkspacePath = ''
  store.messages = []
  store.messageIds = {}
  store.currentSessionId = ''
  store.currentSession = null
  store.newChat = null
  store.activeRuns = {}
  store.unreadSessions = {}
  runningWatch.clear()
  store.queue = []
  store.todos = []
  store.todosSessionId = ''
  store.todosLoading = false
  store.todoBusy = false
  store.scheduled = []
  store.scheduledSessionId = ''
  store.scheduledLoading = false
  store.scheduledBusy = false
  // 上一台电脑的跨会话读取还没回来：作废它，别把旧电脑的任务写进新连接。
  scheduledAllToken += 1
  scheduledAllInFlight = null
  store.scheduledAllGroups = []
  store.scheduledAllAt = ''
  store.todoCounts = {}
  store.evolution = null
  store.evolutionLoading = false
  store.evolutionError = ''
  store.evolutionWorkspace = ''
  store.evolutionAction = ''
  store.evolutionSupported = null
  // 换电脑后能力位重新未知：旧电脑是产品版的结论不能带到新电脑上。
  store.evolutionHost = null
  store.evolutionPersonal = null
  store.evolutionPersonalHasKey = false
  store.evolutionPersonalLoading = false
  store.evolutionPersonalError = ''
  store.evolutionPersonalBusy = null
  evolutionRefreshPromise = null
  evolutionRefreshPath = ''
  evolutionPersonalSeq += 1
  store.permissions = []
  store.respondingPermissions = {}
  store.streamText = ''
  store.streamReasoning = ''
  store.streamRunId = ''
  store.sending = false
  store.stopBusy = false
  store.pauseBusy = false
  store.historyBefore = null
  store.focusMessageId = ''
  store.historyNewer = false
  store.historyLoading = false
  store.historyToken += 1
  store.pendingHistoryReload = ''
  store.loadingSessions = false
  store.agentOnline = false
  store.desktopUpdate = null
  store.desktopUpdateSupported = null
  store.appRestart = null
  store.appRestartBusy = false
  store.superStatus = null
  store.superMessages = []
  store.superLoading = false
  store.superBusy = ''
  store.superError = ''
  store.superSupported = null
  store.observerScope = 'run'
  store.observerBrief = null
  store.observerLoading = false
  store.observerAsking = false
  store.observerError = ''
  store.observerAsked = []
  store.observerSupported = null
  store.agentVersion = ''
  store.serverError = ''
  store.connectionMessage = ''
  store.connectionState = 'idle'
  store.connectionTransport = ''
  lastActiveHint = 0
}

function activatePairing(pairing) {
  if (!pairing) return
  // 这台电脑的连接还活着（从别的电脑切回来）：列表项、store.pairing 与连接共用
  // 同一个配对对象，否则两份副本各写各的收发序号，重连时会被电脑端当成重复帧。
  const live = clients.get(pairing.deviceId)
  if (live?.pairing && live.pairing !== pairing) {
    live.pairing.alias = pairing.alias
    const index = store.pairings.findIndex((item) => item.deviceId === pairing.deviceId)
    if (index >= 0) store.pairings.splice(index, 1, live.pairing)
    pairing = live.pairing
  }
  store.pairing = pairing
  store.deviceName = pairingLabel(pairing, t("我的电脑"))
  store.needPair = false
  store.pairError = ''
  store.unreadSessions = loadUnreadSessions(pairing.deviceId)
  runningWatch.clear()
  const cached = loadSessionsCache(pairing.deviceId)
  if (cached) {
    // 缓存里的运行信息不直接展示，但先记下来：连上电脑后如果它已经不在运行，
    // 说明 App 不在前台时任务结束了，要补一个「已完成」标记。
    for (const session of cached.sessions) {
      if (session?.running && session.id) watchRunning(session.id, session.runId, 0)
    }
    // 旧缓存可能带着上次的运行中标记，冷启动时先全部清掉，等连上电脑再刷新。
    store.sessions = cached.sessions.map(withoutRunState)
    if (cached.roots.length) store.roots = cached.roots
    // 断网冷启动先拿回「路径 → 电脑端显示名」，否则首屏的工作区选择器、
    // 「在「xxx」新建」都会退回英文目录末段，连上电脑后才变回中文名。
    if (cached.workspaceNames && Object.keys(cached.workspaceNames).length) {
      store.workspaceNames = cached.workspaceNames
    }
    // 断网冷启动也要显示上次的待办数量，并补上还没同步的离线待办。
    rebuildTodoCounts()
  }
  startClient()
}

/** 当前电脑的配对失效（被解除、过期、鉴权失败）时，尝试切换到另一台。 */
function handlePairingLost(message) {
  const lostId = store.pairing?.deviceId || ''
  stopClientFor(lostId)
  if (lostId) {
    removePairing(lostId)
    clearSessionsCache(lostId)
    clearOfflineCache(lostId)
  }
  resetSessionState()
  store.pairing = null
  store.deviceName = ''
  const data = loadPairings()
  store.pairings = withLivePairings(data.items)
  const next = data.items.find((item) => !pairingExpiredLocally(item))
  if (next) {
    setActivePairing(next.deviceId)
    activatePairing(next)
    toast(t("已切换到 {v1}", { v1: pairingLabel(next, t('另一台电脑')) }))
    goSessions()
    return
  }
  stopAllClients()
  for (const item of [...data.items]) {
    removePairing(item.deviceId)
    clearSessionsCache(item.deviceId)
    clearOfflineCache(item.deviceId)
  }
  store.pairings = []
  store.needPair = true
  clearKeepAliveRetry()
  stopKeepAliveService()
  refreshKeepAliveDiagnostics()
  store.pairError = message || ''
  goPair(message || '')
}

/** 切换到另一台已配对的电脑；不改变当前页面。 */
export function switchToDevice(deviceId) {
  const target = String(deviceId || '')
  if (!target || target === store.pairing?.deviceId) return false
  const data = setActivePairing(target)
  const pairing = data.items.find((item) => item.deviceId === target)
  if (!pairing) {
    store.pairings = data.items
    return false
  }
  if (pairingExpiredLocally(pairing)) {
    removePairing(target)
    clearSessionsCache(target)
    clearOfflineCache(target)
    store.pairings = loadPairings().items
    toast(t("这台电脑的配对已超过 7 天未使用，请重新扫码"))
    return false
  }
  // 不再断开上一台：它的连接留在 clients 里继续在线，切回来立刻就是通的。
  resetSessionState()
  store.pairings = withLivePairings(data.items)
  activatePairing(pairing)
  toast(t("已切换到 {v1}", { v1: pairingLabel(pairing, t('另一台电脑')) }))
  return true
}

/**
 * 给已配对的电脑改连接名称：只改这台手机保存的显示名，不碰电脑端；
 * 留空表示恢复电脑自报的名字。
 */
export function renameDevice(deviceId, name) {
  const target = String(deviceId || '')
  if (!target) return false
  const item = store.pairings.find((entry) => entry.deviceId === target)
  if (!item) return false
  const next = normalizePairingAlias(name)
  item.alias = next
  const active = store.pairing?.deviceId === target
  if (active) {
    // 当前连着的这台：store.pairing 保持同一个对象，RelayClient 与界面不能各看一份。
    store.pairing.alias = next
    store.deviceName = pairingLabel(store.pairing, t("我的电脑"))
  }
  // 当前这台的列表项与 store.pairing 可能不是同一个对象，两边都要写回同一条记录。
  savePairing(active ? store.pairing : item)
  if (active && item !== store.pairing) savePairing(item)
  toast(
    next
      ? t("已改名为 {v1}", { v1: next })
      : t("已恢复显示 {v1}", { v1: item.deviceName || t('未命名电脑') })
  )
  return true
}

/** 移除一台电脑；移除当前电脑时自动切换到剩下的第一台。 */
export function removeDevice(deviceId) {
  const target = String(deviceId || '')
  if (!target) return false
  if (target === store.pairing?.deviceId) {
    unpair()
    return true
  }
  // 非当前那台也可能正连着：移除前先停掉它的连接。
  stopClientFor(target)
  removePairing(target)
  clearSessionsCache(target)
  clearOfflineCache(target)
  // 保持当前电脑的配对对象引用不变，避免 RelayClient 与界面短暂指向不同对象。
  store.pairings = store.pairings.filter((item) => item.deviceId !== target)
  toast(t("已移除该电脑"))
  return true
}

/**
 * 系统网络恢复（Wi-Fi 与移动网络切换、飞行模式关闭）时立即重连，不必等
 * 指数退避自然到期。只绑定一次；回调里始终引用当前的 client。
 */
function bindNetworkEvents() {
  if (networkListenerBound) return
  try {
    if (typeof uni === 'undefined' || typeof uni.onNetworkStatusChange !== 'function') return
    networkListenerBound = true
    uni.onNetworkStatusChange((event) => {
      if (event?.isConnected !== true) return
      if (!store.pairing) return
      if (!client) {
        startClient()
        return
      }
      // 别的电脑也换了网络：一起拉回在线，切过去时不用等重连。
      for (const live of clients.values()) {
        if (!live.isConnected()) live.onNetworkOnline()
      }
      if (client.isConnected()) void probeConnection()
    })
  } catch {
    networkListenerBound = false
  }
}

function clearKeepAliveRetry() {
  if (keepAliveRetryTimer) clearTimeout(keepAliveRetryTimer)
  keepAliveRetryTimer = null
}

function refreshKeepAliveDiagnostics() {
  const status = getKeepAliveStatus()
  store.keepAliveState = status.started ? 'service' : 'off'
  store.keepAliveError = status.error || ''
}

/**
 * 启动壳里的前台服务，并在失败时重试。
 * `force` 用于回到前台：ROM 可能已经把服务清掉，但 JS 里还记着「已启动」。
 */
function ensureKeepAlive(options = {}) {
  if (!store.pairing) {
    clearKeepAliveRetry()
    stopKeepAliveService()
    refreshKeepAliveDiagnostics()
    return false
  }
  const ok = startKeepAliveService(undefined, { force: options.force === true })
  refreshKeepAliveDiagnostics()
  if (ok || options.retry === false) return ok
  if (keepAliveRetryTimer) return false
  let attempt = 0
  const retry = () => {
    keepAliveRetryTimer = null
    if (!store.pairing || !foreground) return
    if (startKeepAliveService(undefined, { force: true })) {
      refreshKeepAliveDiagnostics()
      return
    }
    refreshKeepAliveDiagnostics()
    attempt += 1
    if (attempt < KEEPALIVE_RETRY_MS.length) {
      keepAliveRetryTimer = setTimeout(retry, KEEPALIVE_RETRY_MS[attempt])
    }
  }
  keepAliveRetryTimer = setTimeout(retry, KEEPALIVE_RETRY_MS[0])
  return false
}

function refreshBatteryState() {
  const value = isBatteryUnrestricted()
  if (typeof value === 'boolean') store.batteryUnrestricted = value
}

function startClient() {
  if (!store.pairing) return
  // 新壳里用前台服务托住进程；旧壳没有这个类，调用会静默失败并退回
  // onAppHide 里的 PARTIAL_WAKE_LOCK。同时可能连着好几台，有配对就一直托住。
  ensureKeepAlive({ force: true })
  refreshBatteryState()
  const live = ensureClient(store.pairing)
  if (!live) return
  client = live
  // 网络恢复事件可能在 App 已经退到后台时补建客户端，创建后对齐前后台状态。
  live.setForeground(foreground)
  if (live.isConnected()) {
    // 这台电脑一直连着（从别的电脑切过来时复用同一条连接），不会再有欢迎帧，
    // 这里主动对账一次，界面才看得到它最新的会话、运行状态与待办。
    handleState({ state: 'connected', transport: live.transport })
    store.serverError = ''
    void refreshAll()
    if (store.currentSessionId) {
      if (store.focusMessageId) void openSessionAt(store.currentSessionId, store.focusMessageId)
      else void reloadHistory()
    }
  } else if (live.state !== 'connecting') {
    live.connect()
  }
  connectOtherClients()
}

/** 其它已配对、未过期的电脑也连上：切过去时连接已经活着，不用等重连。 */
function connectOtherClients() {
  const activeId = store.pairing?.deviceId || ''
  for (const pairing of store.pairings) {
    const id = pairing?.deviceId || ''
    if (!id || id === activeId) continue
    if (pairingExpiredLocally(pairing)) continue
    const live = ensureClient(pairing)
    if (!live) continue
    live.setForeground(foreground)
    if (!live.isConnected() && live.state !== 'connecting') live.connect()
  }
}

export function init() {
  if (initialized) return
  // 先置位避免页面 onLoad/onShow 重入，但任一步抛错都要复位：
  // 否则 initialized 已为 true，后续 init() 全部直接返回，App 永远停在半初始化状态
  // （store.pairing 与 store.ready 不一致，页面渲染不出内容，看起来就是黑屏）。
  initialized = true
  try {
    initI18n()
    bindNetworkEvents()
    store.phoneName = loadPhoneName()
    store.sessionModes = loadSessionModes()
    initTheme()
    // 上次后台回来的结果要跨冷启动保留：进程被回收时，结果只能写在存储里。
    const savedBackgroundReport = readStoredJson(uni, BG_REPORT_KEY)
    store.backgroundReport =
      savedBackgroundReport && typeof savedBackgroundReport === 'object'
        ? savedBackgroundReport
        : null
    const data = loadPairings()
    store.pairings = data.items
    store.ready = true
    if (!data.items.length) {
      store.needPair = true
      return
    }

    let active = data.items.find((item) => item.deviceId === data.activeId) || data.items[0]
    if (pairingExpiredLocally(active)) {
      removePairing(active.deviceId)
      clearSessionsCache(active.deviceId)
      clearOfflineCache(active.deviceId)
      const remaining = loadPairings()
      // 顺手清掉其它已过期的电脑，避免切换列表里出现永远连不上的条目。
      for (const item of [...remaining.items]) {
        if (!pairingExpiredLocally(item)) continue
        removePairing(item.deviceId)
        clearSessionsCache(item.deviceId)
        clearOfflineCache(item.deviceId)
      }
      store.pairings = loadPairings().items
      active = store.pairings.find((item) => !pairingExpiredLocally(item))
      if (!active) {
        store.needPair = true
        store.pairError = t("已超过 7 天未使用，请在电脑上重新生成配对二维码")
        return
      }
    }

    setActivePairing(active.deviceId)
    store.pairings = loadPairings().items
    // 先用上次的会话列表把界面铺满，再在后台刷新（弱网/冷启动体感差别很大）。
    activatePairing(
      store.pairings.find((item) => item.deviceId === active.deviceId) || active
    )
    // 上次读到的定时任务直接铺上：入口数量与「全部任务」弹层在电脑端还没应答
    // （冷启动、弱网、离线）时就有内容，不用等人点开才第一次去读。
    hydrateScheduledCache()
  } catch (err) {
    // 初始化中途失败：复位标记让下次进入页面能重试，同时把界面引向可操作的状态，
    // 绝不能把用户停在一片只有背景色的空页上。
    initialized = false
    store.ready = true
    if (!store.pairing) store.needPair = true
    console.error('[pilot] init 失败', err)
  }
}
export function needsPair() {
  return !store.pairing
}

/**
 * 向已连接的电脑申请一张换机二维码。
 *
 * 二维码只在当前页面内存里停留，不写存储；离开页面或刷新后旧码立即丢弃。
 * 电脑端只接受已认证手机的这个请求，二维码短时有效且只能使用一次。
 */
export async function createConnectQr() {
  if (!client?.isConnected()) throw new Error(t('尚未连接电脑'))
  const data = await request('pairing.transfer', {}, LONG_TIMEOUT)
  const qrDataUrl = String(data?.qrDataUrl || '')
  if (!qrDataUrl.startsWith('data:image/')) throw new Error(t('电脑没有返回连接二维码'))
  return {
    qrDataUrl,
    expiresAt: String(data?.expiresAt || ''),
    mode: data?.mode === 'cloud' ? 'cloud' : 'lan'
  }
}

/** 用扫描/粘贴得到的配对载荷完成配对。 */
export async function pairWithPayload(payload) {
  if (store.pairBusy) return false
  store.pairBusy = true
  store.pairError = ''
  try {
    const keyPair = createKeyPair()
    const phoneId = loadPhoneId()
    const phoneName = loadPhoneName()
    const result = await joinPairing({ payload, keyPair, phoneId, phoneName })
    const now = Date.now()
    const pairing = {
      v: 1,
      relayUrl: result.relayUrl || payload.relayUrl,
      relayWrapped: result.relayWrapped === true,
      fallbackUrl: result.fallbackUrl || '',
      fallbackWrapped: result.fallbackWrapped === true,
      lanUrls: Array.isArray(result.lanUrls) ? result.lanUrls : [],
      room: result.room || payload.room || '',
      roomKey: result.roomKey || payload.roomKey || '',
      access: payload.access || '',
      deviceId: result.deviceId || payload.deviceId,
      deviceName: result.deviceName || payload.deviceName,
      phoneId,
      phoneName,
      token: result.token,
      keys: {
        pcToPhone: exportKey(result.keys.pcToPhone),
        phoneToPc: exportKey(result.keys.phoneToPc)
      },
      // 配对确认占用电脑端 outSeq=1，之后的业务消息从 2 开始；
      // 手机发出的第一条请求从 1 开始。
      outSeq: 0,
      inSeq: 1,
      pairedAt: now,
      lastActiveAt: now
    }
    // 重新配对同一台电脑：只换掉它自己的旧连接，其它电脑照旧连着。
    stopClientFor(pairing.deviceId)
    resetSessionState()
    savePairing(pairing)
    const data = setActivePairing(pairing.deviceId)
    store.pairings = withLivePairings(data.items)
    store.phoneName = phoneName
    store.needPair = false
    activatePairing(
      data.items.find((item) => item.deviceId === pairing.deviceId) || pairing
    )
    return true
  } catch (error) {
    store.pairError = error?.message || String(error)
    return false
  } finally {
    store.pairBusy = false
  }
}

/** 用电脑上显示的 9 位唯一码 + 6 位动态密码直接配对，不需要扫码或电脑确认。 */
export async function pairWithCode({ code, password, relayUrl }) {
  try {
    const payload = codePairingPayload({ code, password, relayUrl })
    return await pairWithPayload(payload)
  } catch (error) {
    store.pairError = error?.message || String(error)
    return false
  }
}

export function updatePhoneName(name) {
  const value = String(name || '').trim().slice(0, 40)
  if (!value) return
  store.phoneName = value
  savePhoneName(value)
  // 多台电脑都保存同一部手机的名字，连接任何一台时电脑端显示一致。
  for (const item of store.pairings) item.phoneName = value
  if (store.pairing) store.pairing.phoneName = value
  for (const item of loadPairings().items) {
    if (item.phoneName !== value) savePairing({ ...item, phoneName: value })
  }
}

/** 解除当前电脑；若还有其它电脑则自动切换过去。 */
export function unpair() {
  const deviceId = store.pairing?.deviceId || ''
  stopClientFor(deviceId)
  if (deviceId) {
    removePairing(deviceId)
    clearSessionsCache(deviceId)
    clearOfflineCache(deviceId)
  }
  resetSessionState()
  store.pairing = null
  store.deviceName = ''
  store.pairError = ''
  const data = loadPairings()
  store.pairings = withLivePairings(data.items)
  const next = data.items.find((item) => !pairingExpiredLocally(item))
  if (next) {
    setActivePairing(next.deviceId)
    activatePairing(next)
    toast(t("已解除当前电脑，切换到 {v1}", { v1: pairingLabel(next, t('另一台电脑')) }))
    return
  }
  stopAllClients()
  for (const item of [...data.items]) {
    removePairing(item.deviceId)
    clearSessionsCache(item.deviceId)
    clearOfflineCache(item.deviceId)
  }
  store.pairings = []
  store.needPair = true
  clearKeepAliveRetry()
  stopKeepAliveService()
  refreshKeepAliveDiagnostics()
  goPair('')
}

export function reconnect() {
  if (!store.pairing) return
  if (client) client.reconnect()
  else startClient()
  // 手动重连时顺带拉起其它电脑掉线的连接；已连上的不受影响。
  connectOtherClients()
}

/** 读取上次进入后台时写的标记，判断进程和连接是否活过了后台。 */
function recordBackgroundReturn() {
  const marker = readStoredJson(uni, BG_HIDE_KEY)
  if (!marker) return
  const report = evaluateBackgroundReturn(
    marker,
    runtimeSession,
    client?.isConnected() === true,
    client?.lastError || '',
    Date.now()
  )
  removeStoredKey(uni, BG_HIDE_KEY)
  if (report.kind === 'first') return
  // 后台明细：回帧数、断开时刻/原因。报告说「连接被断开」时，这几项能直接
  // 区分是系统掉了网络、ROM 掐断，还是回到前台被我们自己探活重建。
  const trace = client?.backgroundTrace?.() || null
  const hiddenAt = Number(marker.at) || 0
  const closeAt = Number(trace?.closeAt) || 0
  const closedInBackground = closeAt > hiddenAt && report.kind !== 'process-gone'
  const stored = {
    ...report,
    at: Date.now(),
    frames: Number(trace?.frames) || 0,
    closedInBackground,
    closeReason: closedInBackground ? String(trace?.closeReason || '') : '',
    probe: trace?.probe || null
  }
  store.backgroundReport = stored
  writeStoredJson(uni, BG_REPORT_KEY, stored)
}

export function onAppShow() {
  foreground = true
  // 先记下后台期间到底发生了什么，再动连接：这份结果要告诉用户（也告诉我们）
  // 是「连接保持」「连接断了」还是「App 被系统回收」。
  recordBackgroundReturn()
  releaseLinkKeepAlive()
  // 前台服务可能已在后台被 ROM 杀掉（而 JS 里仍缓存着「在跑」），回到前台
  // 无条件重发一次；服务在运行时只是重复走 onStartCommand。
  if (store.pairing) ensureKeepAlive({ force: true })
  refreshBatteryState()
  // 前后台切换后链路可能已经是假的。setForeground(true) 会按「距上一帧多久」
  // 决定是否短探活，失效就零退避重建，而不是靠心跳等满 45 秒静默超时。
  client?.setForeground(true)
  // 探活是异步的：等它落定后把结果补进后台报告，设置页才能看到这次回前台
  // 到底是探活成功复用了旧连接，还是探活失败才重建的。
  const shownReport = store.backgroundReport
  const shownProbe = client?.linkProbe
  if (shownReport && shownProbe && typeof shownProbe.then === 'function') {
    void shownProbe.then(() => {
      if (store.backgroundReport !== shownReport) return
      const next = { ...shownReport, probe: client?.lastProbe || null }
      store.backgroundReport = next
      writeStoredJson(uni, BG_REPORT_KEY, next)
    })
  }
  // 回到前台时正停在某个会话里，说明用户已经看到了它的新结果。
  if (currentRoute() === 'pages/chat/index' && store.currentSessionId) {
    clearSessionUnread(store.currentSessionId)
  }
  startForegroundSync()
  if (!store.pairing) return
  // 其它电脑的连接也要拉回前台：它们仍连着，切过去时不该先重连一次。
  for (const [deviceId, live] of clients) {
    if (deviceId === store.pairing.deviceId) continue
    live.setForeground(true)
    if (!live.isConnected() && live.state !== 'connecting') live.reconnect()
  }
  if (!client) {
    startClient()
    return
  }
  if (client.state === 'connecting') return
  if (client.isConnected()) {
    // 连接可能只是「看起来还在」：探活成功再对账，失败则重连。
    void probeConnection()
    return
  }
  client.reconnect()
}

export function onAppHide() {
  // 进入后台前先写标记：如果进程随后被系统回收，下次启动还能知道上一次
  // 后台期间套接字是不是还连着。存储写入是同步的，onHide 结束后也不会丢。
  writeStoredJson(
    uni,
    BG_HIDE_KEY,
    buildHideMarker({
      session: runtimeSession,
      at: Date.now(),
      connected: client?.isConnected() === true,
      keepAlive: store.keepAliveState
    })
  )
  // 趁着还在前台再拉起一次服务（Android 12+ 不允许后台随便启动前台服务）。
  if (store.pairing) ensureKeepAlive({ force: true, retry: false })
  // 保持连接：新壳里前台服务（keepalive-service.js）已经把进程托住；这里的
  // CPU 唤醒锁是旧壳或服务启动失败时的兜底。回到前台立即释放。
  foreground = false
  // 所有电脑的连接一起进后台：留住套接字，回来时不必重连。
  for (const live of clients.values()) live.setForeground(false)
  if (client || clients.size) keepLinkAlive()
  stopForegroundSync()
  lastActiveHint = Date.now()
}

/* ------------------------------------------------------------------ */
/* 发送、停止、审批                                                    */
/* ------------------------------------------------------------------ */

function canSend() {
  if (!client?.isConnected()) {
    toast(t("尚未连接电脑"))
    return false
  }
  if (!store.agentOnline) {
    toast(t("电脑端离线，请确认电脑已打开工具箱"))
    return false
  }
  return true
}

export function runForSession(sessionId) {
  if (!sessionId) return null
  const active = Object.values(store.activeRuns).find((run) => run.sessionId === sessionId)
  if (active) return active
  // 事件暂时没到时，会话行自带的 running 也能让界面显示「执行中」并允许停止。
  const session = store.sessions.find((item) => item.id === sessionId)
  if (!session?.running) return null
  return {
    runId: session.runId || `session-${sessionId}`,
    sessionId,
    cwd: session.cwd || '',
    startedAt: Number(session.runStartedAt) || 0,
    source: 'pc',
    mode: session.approvalMode || '',
    instruction: session.runInstruction || ''
  }
}

export function sessionMode(sessionId) {
  if (!sessionId) return store.defaultMode || DEFAULT_APPROVAL_MODE
  const session = store.sessions.find((item) => item.id === sessionId)
  return normalizeApprovalMode(
    store.sessionModes[sessionId] || session?.approvalMode || store.defaultMode
  )
}

export async function setSessionMode(sessionId, mode) {
  const value = normalizeApprovalMode(mode)
  if (!sessionId) {
    store.defaultMode = value
    return
  }
  store.sessionModes[sessionId] = value
  saveSessionModes(store.sessionModes)
  if (!client?.isConnected()) return
  try {
    const updated = await request('sessions.approvalMode', {
      sessionId,
      approvalMode: value
    })
    if (updated) applySessionUpdate(updated)
  } catch (error) {
    toast(error?.message || t("切换执行模式失败"), 'none', 3000)
  }
}

/**
 * 给单个任务指定会话模型；空串清除，回到项目/全局。
 * 只影响下一次请求，运行中的这一轮不会被换掉。
 */
export async function setSessionModel(sessionId, modelId) {
  if (!sessionId) throw new Error(t("请先打开一个任务"))
  if (!client?.isConnected()) throw new Error(t("电脑端离线，暂时无法切换模型"))
  const value = typeof modelId === 'string' ? modelId.trim() : ''
  const updated = await request('sessions.model', { sessionId, modelId: value })
  if (updated) applySessionUpdate(updated)
  return updated
}

/**
 * 修改任务名称：只动会话标题，不碰工作区、计划、队列和消息。
 * 电脑端离线时直接报错，避免本地改完、下次刷新又被电脑端旧标题覆盖。
 */
export async function renameSession(sessionId, title) {
  const id = String(sessionId || '')
  const next = String(title || '').trim().slice(0, 120)
  if (!id) throw new Error(t("没有选中的任务"))
  if (!next) throw new Error(t("任务名称不能为空"))
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const updated = await request('sessions.rename', { sessionId: id, title: next })
  if (updated) {
    applySessionUpdate(updated)
    return next
  }
  // 旧版电脑端没有回传会话摘要时，至少先改本地标题；刷新列表会以电脑端为准。
  const index = store.sessions.findIndex((item) => item.id === id)
  if (index >= 0) store.sessions[index] = { ...store.sessions[index], title: next }
  if (store.currentSessionId === id && store.currentSession) store.currentSession.title = next
  return next
}

/**
 * 复制任务：电脑端会保留原会话，新建一条从头开始但继承工作区的会话。
 * 成功后刷新列表并把新会话返回给页面跳转。
 */
export async function forkSession(sessionId) {
  const id = String(sessionId || '')
  if (!id) throw new Error(t("没有选中的任务"))
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const created = await request('sessions.fork', { sessionId: id })
  if (created) applySessionUpdate(created)
  await refreshSessions(true)
  return created || null
}

/**
 * 会话被删掉后的本地收尾：未读标记、草稿、待办计数、执行模式缓存，
 * 以及「它恰好是当前打开的会话」时把正文、队列、运行态一起复位，
 * 否则列表里已经没有这条了，页面还在显示它的内容。
 */
function forgetSessionLocally(id) {
  clearSessionUnread(id)
  clearDraft(`session:${id}`)
  delete store.todoCounts[id]
  delete store.sessionModes[id]
  if (store.currentSessionId !== id) return
  store.currentSessionId = ''
  store.currentSession = null
  store.messages = []
  store.messageIds = {}
  store.historyBefore = null
  store.historyNewer = false
  store.tailCount = 0
  store.queue = []
  store.todos = []
  store.todosSessionId = ''
  store.scheduled = []
  store.scheduledSessionId = ''
  resetStream()
}

/**
 * 删除任务：电脑端会同时清掉它的回退点。删除的是当前会话时，
 * 手机端把正文、待办、队列和运行态一起复位，避免继续显示已不存在的任务。
 */
export async function deleteSession(sessionId) {
  const id = String(sessionId || '')
  if (!id) throw new Error(t("没有选中的任务"))
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  await request('sessions.delete', { sessionId: id })
  store.sessions = store.sessions.filter((item) => item.id !== id)
  forgetSessionLocally(id)
  await refreshSessions(true)
  return true
}

/**
 * 清掉「已完成待查看」的提醒标记。
 *
 * 只动本地的标记，不删会话：记录、消息、回退点、待办都留在原地，
 * 用户随时还能点开看。失败提醒（status === 'failed'）保留——那是要人去处理
 * 失败的，顺手清掉等于把问题藏起来。返回清掉的条数，0 表示本来就没得清。
 */
export function clearDoneUnread() {
  const marks = store.unreadSessions || {}
  const ids = doneUnreadIds(marks, store.sessions)
  if (!ids.length) return 0
  for (const id of ids) delete marks[id]
  saveUnreadSessions(storageDeviceId(), marks)
  return ids.length
}

/** 失败/中断后从最后一条指令重新跑一次。 */
export async function retrySession(sessionId = store.currentSessionId) {
  const id = String(sessionId || '')
  if (!id) throw new Error(t("没有选中的任务"))
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  await request('run.retry', { sessionId: id })
  return true
}

/** 回退点：列出、手动创建、恢复文件或对话。 */
export async function loadCheckpoints(sessionId = store.currentSessionId) {
  const id = String(sessionId || '')
  if (!id) return []
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const data = await request('checkpoints.list', { sessionId: id })
  return Array.isArray(data?.checkpoints) ? data.checkpoints : []
}

export async function createCheckpoint(sessionId = store.currentSessionId, label = '') {
  const id = String(sessionId || '')
  if (!id) throw new Error(t("没有选中的任务"))
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const data = await request('checkpoints.create', { sessionId: id, label }, LONG_TIMEOUT)
  return data?.checkpoint || null
}

export async function restoreCheckpoint(
  sessionId,
  checkpointId,
  mode = 'code'
) {
  const id = String(sessionId || '')
  if (!id) throw new Error(t("没有选中的任务"))
  if (!checkpointId) throw new Error(t("没有选中的回退点"))
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const data = await request(
    'checkpoints.restore',
    { sessionId: id, checkpointId, mode },
    LONG_TIMEOUT
  )
  await refreshSessions(true)
  if (store.currentSessionId === id) await reloadHistory()
  return data?.result || null
}

/** 变更审阅：列出本次会话改过的文件，并支持逐个还原。 */
export async function loadChanges(sessionId = store.currentSessionId) {
  const id = String(sessionId || '')
  if (!id) return []
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const data = await request('changes.list', { sessionId: id }, LONG_TIMEOUT)
  return Array.isArray(data?.changes) ? data.changes : []
}

export async function revertChange(sessionId, path) {
  const id = String(sessionId || '')
  if (!id || !path) throw new Error(t("没有选中的文件"))
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const data = await request('changes.revert', { sessionId: id, path }, LONG_TIMEOUT)
  return data?.result || null
}

/**
 * 「会话记忆」：这个会话注入过 / 写下的条目。
 *
 * 选条目的规则在电脑端（shared/memory.ts 的 sessionMemories），手机端只负责展示，
 * 避免两边各写一份排序逻辑后挑选结果不一致。
 *
 * 返回值带 `source`：`pc` / `cache` / `offline` / `error`。记忆只存在电脑端，
 * 离线时用手机上一次在线读到的快照，否则「记忆」点进去就是一张空白页。
 */
export async function loadSessionMemoryDetails(sessionId) {
  const id = String(sessionId || '')
  if (!id) return { memory: [], source: 'none' }
  const deviceId = storageDeviceId()
  if (!client?.isConnected() || !store.agentOnline) {
    const cached = loadSessionMemoryCache(deviceId, id)
    return { memory: cached, source: cached.length ? 'cache' : 'offline' }
  }
  try {
    const data = await request('memory.session', { sessionId: id }, RESOURCE_TIMEOUT)
    const memory = Array.isArray(data?.memory) ? data.memory : []
    // 空列表也写一次：下次离线就能确定「那次确实没有」，不用白等。
    saveSessionMemoryCache(deviceId, id, memory)
    return { memory, source: 'pc' }
  } catch (error) {
    const cached = loadSessionMemoryCache(deviceId, id)
    if (cached.length) return { memory: cached, source: 'cache' }
    throw error
  }
}

export async function loadSessionMemory(sessionId) {
  const result = await loadSessionMemoryDetails(sessionId)
  return result.memory
}

/** 本机缓存里的会话记忆，同步返回，供页面立即上屏。 */
export function cachedSessionMemory(sessionId) {
  const id = String(sessionId || '')
  if (!id) return []
  return loadSessionMemoryCache(storageDeviceId(), id)
}

/** 工作区长期记忆：只操作当前工作区，内容仍只存在电脑端。 */
export async function loadMemory(workspacePath) {
  const path = String(workspacePath || '')
  if (!path) return []
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const data = await request('memory.list', { workspacePath: path }, RESOURCE_TIMEOUT)
  return Array.isArray(data?.memory) ? data.memory : []
}

export async function addMemory(workspacePath, content) {
  const path = String(workspacePath || '')
  const text = String(content || '').trim()
  if (!path) throw new Error(t("没有选中的项目"))
  if (!text) throw new Error(t("记忆内容不能为空"))
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const data = await request('memory.add', { workspacePath: path, content: text })
  return data?.entry || null
}

export async function removeMemory(workspacePath, memoryId) {
  const path = String(workspacePath || '')
  const id = String(memoryId || '')
  if (!path || !id) throw new Error(t("没有选中的记忆"))
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  await request('memory.remove', { workspacePath: path, memoryId: id })
  return true
}

/** 编辑历史指令并让电脑端从这一条重新生成。 */
export async function editMessage(sessionId, messageId, content) {
  const id = String(sessionId || '')
  const text = String(content || '').trim()
  if (!id || !messageId) throw new Error(t("没有选中的消息"))
  if (!text) throw new Error(t("消息不能为空"))
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  await request('chat.edit', { sessionId: id, messageId, content: text }, LONG_TIMEOUT)
  await reloadHistory()
  await refreshSessions(true)
  return true
}

/** 删除一条还没有回复的指令；电脑端会再校验它仍是最后一条消息。 */
export async function deleteMessage(sessionId, messageId) {
  const id = String(sessionId || '')
  const target = String(messageId || '')
  if (!id || !target) throw new Error(t("没有选中的消息"))
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  await request('chat.deleteMessage', { sessionId: id, messageId: target })
  await reloadHistory()
  await refreshSessions(true)
  return true
}

/** 丢掉最后一条回答，用同一条指令重新生成。 */
export async function regenerateMessage(sessionId = store.currentSessionId) {
  const id = String(sessionId || '')
  if (!id) throw new Error(t("没有选中的任务"))
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  await request('chat.regenerate', { sessionId: id }, LONG_TIMEOUT)
  await reloadHistory()
  await refreshSessions(true)
  return true
}

/** 快捷指令：电脑端返回 null 表示用户还没改过预设。 */
export async function loadQuickCommands() {
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const data = await request('quickCommands.get')
  return Array.isArray(data?.commands) ? data.commands : null
}

export async function saveQuickCommands(commands) {
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const rows = (Array.isArray(commands) ? commands : [])
    .map((item) => ({
      ...(item && item.id ? { id: String(item.id) } : {}),
      content: String(item?.content || '').trim()
    }))
    .filter((item) => item.content)
    .slice(0, 8)
  const data = await request('quickCommands.save', { commands: rows })
  return Array.isArray(data?.commands) ? data.commands : rows
}

/** 设置页只读展示：动态工具清单与沙箱状态。 */
export async function loadTools(workspacePath) {
  const path = String(workspacePath || '')
  if (!path) return []
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const data = await request('tools.list', { workspacePath: path })
  return Array.isArray(data?.tools) ? data.tools : []
}

export async function loadSandboxStatus() {
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const data = await request('sandbox.status')
  return data?.status || null
}

/** 设置页只读展示：电脑端系统、CPU、内存、磁盘与运行时。 */
export async function loadSystemInfo() {
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const data = await request('system.info')
  return data?.info || null
}

/**
 * 内视：只读采样电脑端正在运行的服务实例，不接受任何路径参数。
 * 报告只用于展示与复制，手机端不提供任何「按它改」的入口。
 */
export async function loadSelfCheck() {
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const data = await request('selfCheck.run', {}, LONG_TIMEOUT)
  return data?.report || null
}

/**
 * 模块自检：扫描只读、报告只回传最新一份和有限条风险。
 * 真正修改仍由电脑端创建一个普通会话完成，手机只负责选择与确认。
 */
export async function loadModuleCheckState() {
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const data = await request('moduleCheck.state', {}, LONG_TIMEOUT)
  return data?.state || null
}

export async function discoverModuleCheckModules() {
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const data = await request('moduleCheck.discover', {}, LONG_TIMEOUT)
  return {
    // 自检已只扫内置源码：`source` 是新字段，`workspace` 保留给旧电脑端。
    workspace: String(data?.source || data?.workspace || ''),
    modules: Array.isArray(data?.modules) ? data.modules.filter(Boolean) : []
  }
}

export async function runModuleCheck(moduleIds = []) {
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const ids = (Array.isArray(moduleIds) ? moduleIds : [])
    .map((id) => String(id || '').trim())
    .filter(Boolean)
    .slice(0, 200)
  // 扫描要读完整份源码，网络慢或项目大时明显超过普通请求的 60 秒。
  const data = await request(
    'moduleCheck.run',
    ids.length ? { moduleIds: ids } : {},
    180_000
  )
  return data?.report || null
}

export async function saveModuleCheckSettings(settings) {
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const input = settings && typeof settings === 'object' ? settings : {}
  const payload = {}
  if (typeof input.enabled === 'boolean') payload.enabled = input.enabled
  if (Number.isFinite(Number(input.intervalHours))) {
    payload.intervalHours = Number(input.intervalHours)
  }
  if (Array.isArray(input.modules)) {
    payload.modules = input.modules
      .map((id) => String(id || '').trim())
      .filter(Boolean)
      .slice(0, 200)
  }
  const data = await request('moduleCheck.settings', { settings: payload }, LONG_TIMEOUT)
  return data?.state || null
}

/**
 * 自主探索学习：开关与来源白名单是电脑端全局设置，账本按工作区读取。
 * 手机只做开关、白名单和账本展示；真正的抓取仍由电脑端守门层执行。
 */
export async function loadLearningState(workspacePath) {
  const path = String(workspacePath || '')
  if (!path) throw new Error(t('尚未打开工作区'))
  if (!client?.isConnected()) throw new Error(t('尚未连接电脑'))
  const data = await request('learning.state', { workspacePath: path }, LONG_TIMEOUT)
  return data?.state || null
}

export async function saveLearningSettings(workspacePath, settings) {
  const path = String(workspacePath || '')
  if (!path) throw new Error(t('尚未打开工作区'))
  if (!client?.isConnected()) throw new Error(t('尚未连接电脑'))
  const input = settings && typeof settings === 'object' ? settings : {}
  const payload = {}
  if (typeof input.enabled === 'boolean') payload.enabled = input.enabled
  if (Array.isArray(input.hosts)) {
    payload.hosts = input.hosts
      .map((host) => String(host || '').trim())
      .filter(Boolean)
      .slice(0, 50)
  }
  const data = await request(
    'learning.settings',
    { workspacePath: path, settings: payload },
    LONG_TIMEOUT
  )
  return data?.state || null
}

export async function acceptModuleCheck(reportId, riskIds, selfModify = false) {
  const id = String(reportId || '')
  const risks = (Array.isArray(riskIds) ? riskIds : [])
    .map((riskId) => String(riskId || '').trim())
    .filter(Boolean)
    .slice(0, 200)
  if (!id) throw new Error(t("没有选中的自检报告"))
  if (!risks.length) throw new Error(t("请先勾选要优化的风险点"))
  if (!client?.isConnected()) throw new Error(t("尚未连接电脑"))
  const data = await request(
    'moduleCheck.accept',
    { reportId: id, riskIds: risks, selfModify: selfModify === true },
    LONG_TIMEOUT
  )
  const sessionId = String(data?.sessionId || '')
  if (sessionId) await refreshSessions(true)
  return {
    sessionId,
    queued: data?.queued === true,
    selfModify: data?.selfModify === true,
    proposalId: String(data?.proposalId || '')
  }
}

function removeLocalMessage(id) {
  if (!id) return
  store.messages = store.messages.filter((message) => message?.id !== id)
  delete store.messageIds[id]
}

export async function sendMessage(text, options = {}) {
  const prompt = String(text || '').trim()
  const images = Array.isArray(options.images)
    ? options.images.filter((url) => typeof url === 'string' && url.startsWith('data:image/')).slice(0, 3)
    : []
  const references = Array.isArray(options.references)
    ? options.references.filter((path) => typeof path === 'string' && path.trim()).slice(0, 8)
    : []
  if ((!prompt && images.length === 0 && references.length === 0) || store.sending) return false
  if (!canSend()) return false

  const newChat = store.newChat
  let sessionId = store.currentSessionId
  if (!sessionId && !newChat) {
    toast(t("请先选择或新建会话"))
    return false
  }

  const mode = normalizeApprovalMode(
    options.mode || (sessionId ? sessionMode(sessionId) : store.defaultMode)
  )
  const localId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  let createdSession = false
  store.sending = true
  try {
    if (!sessionId) {
      const created = await request('sessions.create', {
        workspacePath: newChat.cwd || ''
      })
      if (!created?.id) throw new Error(t("创建会话失败"))
      sessionId = created.id
      createdSession = true
      store.currentSessionId = sessionId
      store.currentSession = normalizeSession({
        ...created,
        title:
          created.title ||
          prompt.slice(0, 24) ||
          (images.length ? t("图片") : references.length ? t("参照") : t("新对话")),
        workspaceName: newChat.workspaceName || ''
      })
      store.sessions.unshift(store.currentSession)
      store.newChat = null
      store.pendingHistoryReload = sessionId
      // 新会话刚拿到 ID，队列和待办都要切到它自己的清单。
      store.queue = []
      store.todos = []
      store.todosSessionId = ''
      store.scheduled = []
      store.scheduledSessionId = ''
      void loadTodos(sessionId)
      void loadScheduled(sessionId)
    }

    const listed = store.sessions.find((item) => item.id === sessionId)
    if (listed && listed.approvalMode !== mode) {
      try {
        const updated = await request('sessions.approvalMode', {
          sessionId,
          approvalMode: mode
        })
        if (updated) applySessionUpdate(updated)
      } catch (error) {
        toast(t("切换执行模式失败：{v1}", { v1: error?.message || error }), 'none', 3000)
      }
    }
    store.sessionModes[sessionId] = mode
    saveSessionModes(store.sessionModes)

    // 先乐观显示用户消息；如果被排队或发送失败再撤回。
    const blocks = []
    if (prompt) blocks.push({ type: 'text', text: prompt })
    for (const path of references) blocks.push({ type: 'reference', path })
    for (const url of images) blocks.push({ type: 'image', url })
    pushMessage({
      id: localId,
      role: 'user',
      blocks,
      timestamp: new Date().toISOString()
    })

    const data = await request(
      'chat.send',
      {
        sessionId,
        content: prompt,
        delivery: 'queue',
        ...(images.length ? { images } : {}),
        ...(references.length ? { references } : {})
      },
      LONG_TIMEOUT
    )

    if (data?.queued) {
      removeLocalMessage(localId)
      toast(t("已加入排队，当前任务结束后执行"))
      void refreshQueue()
      void refreshSessions(true)
      return true
    }

    // 电脑端已接受新指令，之前暂停的任务视为恢复。
    setSessionPaused(sessionId, false)
    if (!createdSession) store.streamRunId = ''
    void refreshSessions(true)
    return true
  } catch (error) {
    removeLocalMessage(localId)
    if (createdSession) {
      store.currentSessionId = ''
      store.currentSession = null
      store.sessions = store.sessions.filter((item) => item.id !== sessionId)
      store.messages = []
      store.messageIds = {}
    }
    const message = String(error?.message || t("发送失败"))
    toast(
      references.length > 0 && message.includes(t("相对路径"))
        ? t("电脑端还不支持参照其他项目，请先升级电脑端 Pilot")
        : message,
      'none',
      4000
    )
    return false
  } finally {
    store.sending = false
  }
}

export async function stopRun() {
  const sessionId = store.currentSessionId
  if (!sessionId || store.stopBusy) return
  store.stopBusy = true
  try {
    await request('chat.stop', { sessionId })
    toast(t("已请求停止"))
  } catch (error) {
    toast(error?.message || t("停止失败"), 'none', 3000)
  } finally {
    store.stopBusy = false
  }
}

/** 暂停当前任务：电脑端在安全位置中断并保留会话，稍后可以用「继续」恢复。 */
export async function pauseRun() {
  const sessionId = store.currentSessionId
  if (!sessionId || store.pauseBusy) return
  store.pauseBusy = true
  try {
    await request('chat.pause', { sessionId })
    toast(t("已暂停，可点「继续」接着做"), 'none', 3000)
  } catch (error) {
    toast(error?.message || t("暂停失败"), 'none', 3000)
  } finally {
    store.pauseBusy = false
  }
}

/** 继续被暂停的任务：电脑端用会话里保存的中断指令续跑。 */
export async function resumeSession() {
  const sessionId = store.currentSessionId
  if (!sessionId || store.sending) return false
  const listed = store.sessions.find((item) => item.id === sessionId)
  if (!store.currentSession?.paused && !listed?.paused) return false
  setSessionPaused(sessionId, false)
  store.sending = true
  try {
    const data = await request('chat.resume', { sessionId }, LONG_TIMEOUT)
    if (data?.queued) toast(t("已加入排队，当前任务结束后执行"))
    void refreshSessions(true)
    return true
  } catch (error) {
    setSessionPaused(sessionId, true)
    toast(error?.message || t("继续失败"), 'none', 3000)
    return false
  } finally {
    store.sending = false
  }
}

export async function respondPermission(requestId, behavior) {
  if (!requestId || store.respondingPermissions[requestId]) return
  const requestItem = store.permissions.find((item) => item.requestId === requestId)
  if (!requestItem) return
  store.respondingPermissions[requestId] = true
  try {
    if (behavior === 'allow_always') {
      await request('approval.allowSession', {
        callId: requestId,
        sessionId: requestItem.sessionId
      })
    } else {
      await request('approval.decide', {
        callId: requestId,
        approved: behavior !== 'deny',
        reason: behavior === 'deny' ? t("用户在手机上拒绝") : undefined
      })
    }
    store.permissions = store.permissions.filter((item) => item.requestId !== requestId)
    delete store.respondingPermissions[requestId]
    toast(
      behavior === 'deny'
        ? t("已拒绝该操作")
        : behavior === 'allow_always'
          ? t("已允许，本会话后续自动执行")
          : t("已允许该操作"),
      'none',
      1600
    )
  } catch (error) {
    delete store.respondingPermissions[requestId]
    toast(error?.message || t("审批失败"), 'none', 3000)
  }
}

export async function insertQueueItem(queueId) {
  const sessionId = store.currentSessionId
  if (!sessionId) return
  try {
    await request('queue.insert', { sessionId, taskId: queueId })
    toast(t("已插入当前任务，下一步生效"))
    void refreshQueue()
  } catch (error) {
    toast(error?.message || t("插入失败"), 'none', 3000)
  }
}

/** 调整排队顺序：把某条排队消息上移或下移一位，超出边界时什么也不做。 */
export async function moveQueueItem(queueId, direction) {
  const sessionId = store.currentSessionId
  if (!sessionId || !queueId) return false
  if (direction !== 'up' && direction !== 'down') return false
  const rows = visibleQueue(sessionId)
  const index = rows.findIndex((item) => item.queueId === queueId)
  if (index < 0) return false
  if (direction === 'up' ? index === 0 : index === rows.length - 1) return false
  try {
    await request('queue.move', { sessionId, taskId: queueId, direction })
    // 电脑端会广播 queue.changed，这里只做一次纠正性刷新，避免顺序回跳。
    void refreshQueue()
    return true
  } catch (error) {
    toast(error?.message || t("调整顺序失败"), 'none', 3000)
    void refreshQueue()
    return false
  }
}

export async function removeQueueItem(queueId) {
  const sessionId = store.currentSessionId
  if (!sessionId) return
  try {
    await request('queue.remove', { sessionId, taskId: queueId })
    void refreshQueue()
  } catch (error) {
    toast(error?.message || t("移除失败"), 'none', 3000)
  }
}

/** 原地修改排队消息内容，不改变它在队列里的位置。 */
export async function updateQueueItem(queueId, prompt, attachments = {}) {
  const sessionId = store.currentSessionId
  const value = String(prompt || '').trim()
  const images = Array.isArray(attachments.images)
    ? attachments.images.filter((url) => typeof url === 'string' && url.startsWith('data:image/')).slice(0, 3)
    : []
  const references = Array.isArray(attachments.references)
    ? attachments.references.filter((path) => typeof path === 'string' && path.trim()).slice(0, 8)
    : []
  // 只有图片或参照也能保存：电脑端 queue.update 同样只拒绝「既没文字也没附件」。
  if (!sessionId || !queueId || (!value && !images.length && !references.length)) {
    toast(t("排队消息内容不能为空"))
    return false
  }
  // 手机端编辑态总是带着完整附件清单来，所以两个字段都传：空数组表示清掉这类附件。
  const hasAttachments = attachments && typeof attachments === 'object'
  try {
    await request('queue.update', {
      sessionId,
      taskId: queueId,
      content: value,
      ...(hasAttachments ? { images, references } : {})
    })
    await refreshQueue()
    toast(t("排队消息已更新"))
    return true
  } catch (error) {
    toast(error?.message || t("修改排队消息失败"), 'none', 3000)
    void refreshQueue()
    return false
  }
}

/** 排队消息转入所属会话的待办；内容只暂存，不会自动发送。 */
export async function convertQueueItemToTodo(queueId) {
  const sessionId = store.currentSessionId
  const item = store.queue.find((entry) => entry.queueId === queueId)
  if (!sessionId || !item) return false
  if (!todosOnline()) {
    toast(t("电脑端离线，暂时无法转入待办"), 'none', 3000)
    return false
  }
  try {
    await request('queue.toTodo', { sessionId, taskId: queueId })
    await refreshQueue()
    await loadTodos(sessionId)
    toast(t("已从队列转入待办，确认后再发送"))
    return true
  } catch (error) {
    toast(error?.message || t("转入待办失败"), 'none', 3500)
    void refreshQueue()
    return false
  }
}

/* ------------------------------------------------------------------ */
/* 定时任务                                                            */
/* ------------------------------------------------------------------ */

let scheduledToken = 0

function scheduledLinkOnline() {
  return Boolean(client?.isConnected())
}

function scheduledOnline() {
  return scheduledLinkOnline() && store.agentOnline
}

export async function loadScheduled(sessionId = store.currentSessionId) {
  const key = String(sessionId || '')
  if (!key || !scheduledOnline()) return
  const token = ++scheduledToken
  store.scheduledLoading = true
  try {
    const data = await request('schedules.list', { sessionId: key })
    if (token !== scheduledToken || store.currentSessionId !== key) return
    store.scheduled = Array.isArray(data?.tasks) ? data.tasks : []
    store.scheduledSessionId = key
  } catch {
    // 定时任务面板按需重试，这里不打扰用户。
  } finally {
    if (token === scheduledToken) store.scheduledLoading = false
  }
}

let scheduledAllToken = 0
// 同一时刻只跑一次跨会话读取：refreshAll 与「全部任务」弹层几乎会同时发起，
// 各发一份只会互相把对方判成「被抢占」，弹层于是拿到空结果。
let scheduledAllInFlight = null

/**
 * 用本地缓存把「全部任务」铺上。
 *
 * 与「全部待办」同一套做法：待办从 storage 读上一次的结果，所以冷启动、
 * 电脑端离线时点开也能看到内容；定时任务早先只放在内存里，App 一重启
 * 入口数字和弹层就都空了——这正是「待办能看、任务看不到」的差别。
 *
 * 只在内存为空时灌一次，避免覆盖刚联网读到的更新结果。
 * @returns {number} 补进内存的分组数
 */
export function hydrateScheduledCache() {
  if (store.scheduledAllGroups?.length) return 0
  const deviceId = storageDeviceId()
  if (!deviceId) return 0
  const groups = loadScheduledCache(deviceId)
  if (!groups.length) return 0
  store.scheduledAllGroups = groups
  return groups.length
}

/**
 * `schedules.listAll`：新版电脑端一次给出全部分组（含其它工作区、会话已删除的任务）。
 *
 * 返回 { groups, supported, fallback, offline, failed }：
 * - supported 为真：电脑端答了全部分组；
 * - fallback 为真：这台电脑端不认识该方法（旧版），调用方改走逐会话 `schedules.list`；
 * - 两者都不为真：链路没通（超时 / 未连接 / 断线），不要再逐会话重扫，
 *   直接把缓存交回页面并标记 failed。
 * 被后发的读取抢占时返回 SCHEDULED_ALL_STALE。
 */
async function requestAllScheduledQuietly(token) {
  try {
    const data = await request('schedules.listAll', {}, ALL_SCHEDULED_TIMEOUT)
    if (token !== scheduledAllToken) return SCHEDULED_ALL_STALE
    if (!Array.isArray(data?.groups)) return { groups: [], supported: false, fallback: true, error: 'bad-shape' }
    return {
      groups: data.groups.filter((group) => Array.isArray(group?.tasks) && group.tasks.length),
      // raw 是电脑端原始组数：与规整后的组数不一致就说明有整组被字段筛掉了，
      // 真机上「接口答了但弹层还是空」时靠这一对数秒分清是哪种。
      raw: data.groups.length,
      supported: true
    }
  } catch (error) {
    if (token !== scheduledAllToken) return SCHEDULED_ALL_STALE
    const failure = classifyListAllFailure(error, store.scheduledAllGroups)
    const message = error instanceof Error ? error.message : String(error || '')
    // 旧电脑端会立刻回「不支持该操作」，几乎不耗时，值得退回逐会话读取。
    if (failure.kind === 'unsupported') {
      return { groups: [], supported: false, fallback: true, error: message }
    }
    // 其余都是链路问题：76 个会话要十几批、每批 8 秒上限，重扫只会把弹层
    // 再多钉几十秒，看起来还是「点了没反应」。直接说这次没读到。
    return {
      groups: failure.groups,
      supported: false,
      fallback: false,
      offline: !scheduledLinkOnline(),
      failed: true,
      error: message
    }
  }
}

/**
 * 被后发的一次读取抢占时返回它。
 *
 * token 只是「最后一次读取算数」，但调用方（首页弹层）拿到空数组分不清
 * 「真的没有任务」和「这次读取作废了」，会把已有列表错清成空。groups 为 null
 * 就是告诉调用方：保留你手上的那份。
 */
const SCHEDULED_ALL_STALE = Object.freeze({ groups: null, offline: false, stale: true })

// 主路径（一次往返）等 12 秒；兜底路径每批 6 个、单条 8 秒。
const ALL_SCHEDULED_TIMEOUT = 12_000
const SCHEDULED_SESSION_TIMEOUT = 8_000
const SCHEDULED_SESSION_BATCH = 6
// 兜底路径的总预算：会话多时逐条读能拖到一分钟以上，弹层会一直停在
// 「正在读取定时任务…」。超出预算的会话沿用缓存，这一轮按「没读完」处理。
const SCHEDULED_SESSION_BUDGET = 12_000

/** 把 listAll 的分组规整成弹层吃的形状：丢掉空组、缺 sessionId 的脏数据。 */
function normalizeScheduledGroups(rawGroups) {
  const groups = []
  for (const entry of Array.isArray(rawGroups) ? rawGroups : []) {
    const sessionId = String(entry?.sessionId || '')
    const tasks = Array.isArray(entry?.tasks) ? entry.tasks.filter((task) => task?.id) : []
    if (!sessionId || !tasks.length) continue
    groups.push({ ...entry, sessionId, tasks })
  }
  return groups
}

/**
 * 首页「全部任务」：按会话汇总定时任务，和「全部待办」走同一条链路。
 *
 * 读取顺序就是真机上「点开看不到内容」的成因，别再改回去：
 *   1. 先问一次 `schedules.listAll`——新版电脑端一次返回所有工作区的分组（含会话已删掉
 *      的任务，带 missing 标记），一次往返就够；
 *   2. 只有它不支持（旧电脑端）或报错时，才退回逐个会话读 `schedules.list`。这条老路
 *      每 6 个一批、串行分批，会话多时要几十次往返，只能当兜底。
 * 早先的顺序反着：先逐会话拉完最后一个会话，再轮到 listAll。会话一多，弹层就一直停在
 * 「正在读取定时任务…」，看起来和「点了没反应」一样——而「全部待办」只对有待办的
 * 会话发请求，所以那边一直是好的。
 * 任一边读到内容就算成功，两边都拿不到才告诉页面「这次没读到」。
 * 返回值：{ groups, offline, stale, failed }——offline 为真时页面提示「电脑端离线」；
 * stale 为真时 groups 为 null，调用方不要覆盖已有列表；failed 为真表示这次一条都没读到
 * （缓存里有的仍是上一次的结果），页面据此说「没读到」而不是「没有任务」。
 */
export async function loadAllScheduled() {
  // 先补一次本地缓存：这是「点开就有东西看」的底线，联网只是把它更新掉。
  hydrateScheduledCache()
  if (scheduledAllInFlight) return scheduledAllInFlight
  const run = runAllScheduledLoad().finally(() => {
    if (scheduledAllInFlight === run) scheduledAllInFlight = null
  })
  scheduledAllInFlight = run
  return run
}

async function runAllScheduledLoad() {
  const token = ++scheduledAllToken
  const startedAt = Date.now()
  if (!scheduledOnline()) {
    // 离线：把上一次读到的分组原样带回去，页面据此说「离线」，而不是「没有任务」。
    const groups = store.scheduledAllGroups.slice()
    noteScheduledDiag('offline', startedAt, groups, { offline: true })
    return { groups, offline: true, stale: false, failed: false }
  }
  // 第一路：一次拿回全部分组。旧电脑端不认识这个方法时会立刻回错误，几乎不耗时。
  const all = await requestAllScheduledQuietly(token)
  if (all === SCHEDULED_ALL_STALE) {
    noteScheduledDiag('stale', startedAt, store.scheduledAllGroups, { stale: true })
    return SCHEDULED_ALL_STALE
  }
  const listAllGroups = all.supported ? normalizeScheduledGroups(all.groups) : []
  if (listAllGroups.length) {
    // 接口能答且有内容：这就是全部（含其它工作区、会话已删掉的任务）。
    store.scheduledAllGroups = listAllGroups
    store.scheduledAllAt = new Date().toISOString()
    saveScheduledCache(storageDeviceId(), listAllGroups)
    noteScheduledDiag('listAll', startedAt, listAllGroups, { raw: Number(all.raw) || 0 })
    return { groups: listAllGroups, offline: false, stale: false, failed: false }
  }
  // 答了但一组都没有，或者根本没答：都不能就此收场。电脑端的 listAll 是按它自己的
  // 会话表拼组的，拼不出来时给的是空数组（不是错误），手机端拿到空就跟「一条任务
  // 也没有」长得一模一样。而「全部待办」一直是好的——它走的是逐会话读取，说明这条
  // 路真机上是通的。用同一份 store.sessions 再核对一次，比拿空结果覆盖缓存可靠。
  if (!all.offline && store.sessions.length) {
    const why = all.supported ? 'empty-groups' : String(all.error || 'no-reply')
    return loadAllScheduledBySession(token, startedAt, why)
  }
  // 离线、或手机本地连会话列表都还没有：兜底必然全空，直接说这次没读到。
  // 注意这里不能直接把 `all.groups`（往往是空数组）交出去：空数组会被页面当成
  // 「读到了一份空的列表」覆盖缓存，而它其实只是「这次没读到」。
  const cachedGroups = Array.isArray(store.scheduledAllGroups)
    ? store.scheduledAllGroups.slice()
    : []
  const groups = Array.isArray(all.groups) && all.groups.length ? all.groups : cachedGroups
  noteScheduledDiag('listAll', startedAt, groups, {
    failed: true,
    offline: Boolean(all.offline),
    error: String(all.error || 'no-reply')
  })
  return {
    groups,
    offline: Boolean(all.offline),
    stale: false,
    failed: true
  }
}

/** 一次读取的行数：诊断与留痕都用它，避免各处口径不一。 */
function countScheduledRows(groups) {
  let tasks = 0
  for (const group of Array.isArray(groups) ? groups : []) {
    tasks += Array.isArray(group?.tasks) ? group.tasks.length : 0
  }
  return { groups: Array.isArray(groups) ? groups.length : 0, tasks }
}

/**
 * 记下这次跨会话读取的来龙去脉。
 *
 * 手机上没有调试终端，而「弹层是空的」有五种成因（离线 / 被抢占 / listAll 超时 /
 * 电脑端答了但字段对不上 / 逐会话兜底一个都没回），从界面上一模一样。空态里
 * 把这次走的路、耗时、行数写出来，截图就能定位，不必再猜。
 */
function noteScheduledDiag(source, startedAt, groups, extra = {}) {
  store.scheduledAllDiag = {
    source,
    at: new Date().toISOString(),
    ms: Math.max(0, Date.now() - startedAt),
    ...countScheduledRows(groups),
    ...extra
  }
}

/**
 * 旧电脑端的兜底路径：逐个会话读 `schedules.list`。
 *
 * 分批而不是一次全发，是为了不把中继挤满；单条给 8 秒，会话再多也不会像默认 20 秒
 * 那样把弹层卡在加载态好几分钟。
 */
async function loadAllScheduledBySession(token, startedAt = Date.now(), listAllError = '') {
  const cached = new Map()
  for (const group of store.scheduledAllGroups || []) {
    if (group?.sessionId) cached.set(String(group.sessionId), group)
  }
  const sessions = store.sessions.filter((session) => session?.id)
  // 会话多时一次并发几十个请求会把中继挤满，按 6 个一批顺序发。
  const results = []
  const deadline = Date.now() + SCHEDULED_SESSION_BUDGET
  for (let index = 0; index < sessions.length; index += SCHEDULED_SESSION_BATCH) {
    // 上一批已经用完预算：剩下的会话沿用缓存，别让弹层继续等下去。
    if (index > 0 && Date.now() > deadline) break
    const batch = sessions.slice(index, index + SCHEDULED_SESSION_BATCH)
    results.push(
      ...(await Promise.allSettled(
        batch.map((session) =>
          request('schedules.list', { sessionId: session.id }, SCHEDULED_SESSION_TIMEOUT)
        )
      ))
    )
    if (token !== scheduledAllToken) return SCHEDULED_ALL_STALE
  }
  if (token !== scheduledAllToken) return SCHEDULED_ALL_STALE
  const groups = []
  let answered = 0
  results.forEach((result, index) => {
    const session = sessions[index]
    const sessionId = String(session.id)
    const base = {
      sessionId,
      sessionTitle: session.title || '',
      workspacePath: session.cwd || session.workspacePath || '',
      missing: false
    }
    if (result.status !== 'fulfilled') {
      // 单个会话读失败：这条会话沿用缓存里的任务，别让它在弹层里凭空消失。
      const previous = cached.get(sessionId)
      if (previous?.tasks?.length) groups.push({ ...previous, ...base, tasks: previous.tasks })
      return
    }
    answered += 1
    const tasks = Array.isArray(result.value?.tasks) ? result.value.tasks : []
    if (tasks.length) groups.push({ ...base, tasks })
  })
  // 已经不在首页列表里的旧分组（会话被删、或换了电脑）保留下来，页面把标题
  // 换成「会话已删除」，人还能看到任务内容而不是整条消失。
  const seen = new Set(sessions.map((session) => String(session.id)))
  for (const [sessionId, group] of cached) {
    if (seen.has(sessionId) || !group?.tasks?.length) continue
    groups.push({ ...group, missing: true })
  }
  const finalGroups = groups
  // 两条路都没读到：不能拿空结果覆盖缓存，否则入口的数量会整片消失；同时告诉
  // 调用方「这次没读到」，别把弹层显示成「还没有定时任务」。
  //
  // 真机上还有第二种空：每个会话都回了，但回的 `tasks` 全是空的（电脑端的会话 id
  // 与手机端首页列出来的 id 对不上时就是这样）。这种「答了但一条都没有」同样不能
  // 覆盖缓存——真遇到时缓存里往往还躺着上次读到的任务，写空就再也翻不回来了。
  if (!finalGroups.length && store.scheduledAllGroups.length) {
    noteScheduledDiag('bySession', startedAt, store.scheduledAllGroups, {
      failed: true,
      error: listAllError || (answered ? 'answered-empty' : 'no-session-reply'),
      answered,
      sessions: sessions.length
    })
    return { groups: store.scheduledAllGroups.slice(), offline: false, stale: false, failed: true }
  }
  if (!answered && !finalGroups.length) {
    noteScheduledDiag('bySession', startedAt, store.scheduledAllGroups, {
      failed: true,
      error: listAllError || 'no-session-reply',
      sessions: sessions.length
    })
    return { groups: store.scheduledAllGroups.slice(), offline: false, stale: false, failed: true }
  }
  store.scheduledAllGroups = finalGroups
  store.scheduledAllAt = new Date().toISOString()
  saveScheduledCache(storageDeviceId(), finalGroups)
  noteScheduledDiag('bySession', startedAt, finalGroups, {
    answered,
    sessions: sessions.length,
    ...(listAllError ? { error: listAllError } : {})
  })
  return { groups: finalGroups, offline: false, stale: false, failed: false }
}

/** 首页汇总条的数量：启用中的任务数与会话数，口径与弹层一致。 */
export function scheduledOverviewCounts() {
  let tasks = 0
  let sessions = 0
  for (const group of store.scheduledAllGroups || []) {
    const list = Array.isArray(group?.tasks) ? group.tasks : []
    if (!list.length) continue
    sessions += 1
    tasks += list.filter((task) => task?.enabled !== false).length
  }
  return { tasks, sessions }
}

function requireScheduledSession() {
  const sessionId = store.currentSessionId
  if (!sessionId || store.scheduledBusy) return ''
  if (!scheduledOnline()) {
    toast(t("电脑端离线，暂时无法操作定时任务"), 'none', 3000)
    return ''
  }
  return sessionId
}

export async function addScheduledTask(input) {
  const sessionId = requireScheduledSession()
  if (!sessionId) return false
  store.scheduledBusy = true
  try {
    await request('schedules.add', { sessionId, ...input })
    await loadScheduled(sessionId)
    toast(t("已添加定时任务"))
    return true
  } catch (error) {
    toast(error?.message || t("添加定时任务失败"), 'none', 3500)
    return false
  } finally {
    store.scheduledBusy = false
  }
}

export async function updateScheduledTask(taskId, input) {
  const sessionId = requireScheduledSession()
  if (!sessionId || !taskId) return false
  store.scheduledBusy = true
  try {
    await request('schedules.update', { sessionId, taskId, ...input })
    await loadScheduled(sessionId)
    return true
  } catch (error) {
    toast(error?.message || t("修改定时任务失败"), 'none', 3500)
    return false
  } finally {
    store.scheduledBusy = false
  }
}

export async function removeScheduledTask(taskId) {
  const sessionId = requireScheduledSession()
  if (!sessionId || !taskId) return false
  store.scheduledBusy = true
  try {
    await request('schedules.remove', { sessionId, taskId })
    await loadScheduled(sessionId)
    toast(t("已删除定时任务"))
    return true
  } catch (error) {
    toast(error?.message || t("删除定时任务失败"), 'none', 3500)
    return false
  } finally {
    store.scheduledBusy = false
  }
}

/** 待办转定时任务；电脑端完成后待办会从清单移除。 */
export async function convertTodoToSchedule(todoId, input) {
  const sessionId = requireScheduledSession()
  if (!sessionId || !todoId) return false
  const todo = store.todos.find((item) => item?.id === todoId)
  if (todo?.offline) {
    toast(t("这条待办还没同步到电脑，联网后再转定时任务"), 'none', 3500)
    return false
  }
  store.scheduledBusy = true
  try {
    await request('todos.toSchedule', { sessionId, todoId, ...input })
    await loadTodos(sessionId)
    await loadScheduled(sessionId)
    toast(t("已把待办转为定时任务"))
    return true
  } catch (error) {
    toast(error?.message || t("转为定时任务失败"), 'none', 3500)
    return false
  } finally {
    store.scheduledBusy = false
  }
}

/** 定时任务转回待办；不会自动发送。 */
export async function convertScheduleToTodo(taskId) {
  const sessionId = requireScheduledSession()
  if (!sessionId || !taskId) return false
  store.scheduledBusy = true
  try {
    await request('schedules.toTodo', { sessionId, taskId })
    await loadScheduled(sessionId)
    await loadTodos(sessionId)
    toast(t("已把定时任务转为待办"))
    return true
  } catch (error) {
    toast(error?.message || t("转为待办失败"), 'none', 3500)
    return false
  } finally {
    store.scheduledBusy = false
  }
}

/* ------------------------------------------------------------------ */
/* 待办                                                                */
/* ------------------------------------------------------------------ */

let todosToken = 0
let offlineSyncRunning = false

/** 待办要写到电脑端才算同步成功；中继连着但电脑端离线时也按离线处理。 */
function todosOnline() {
  return Boolean(client?.isConnected()) && store.agentOnline
}

function pendingTodoCount(rows) {
  return (Array.isArray(rows) ? rows : []).filter((item) => item?.status === 'pending').length
}

function setTodoCount(sessionId, count) {
  const key = String(sessionId || '')
  if (!key) return
  const value = Number(count) || 0
  if (value > 0) store.todoCounts[key] = value
  else delete store.todoCounts[key]
}

/**
 * 重建会话列表的待办数量：电脑端返回的计数 + 手机上还没补发的离线待办。
 * 旧版插件没有 todoPendingCount 时，至少保留当前会话已经读到的数量。
 */
function rebuildTodoCounts() {
  const counts = {}
  const localMerged = new Set()
  for (const session of store.sessions) {
    if (!session?.id) continue
    if (session.todoPendingCount !== undefined) {
      const value = Number(session.todoPendingCount) || 0
      if (value > 0) counts[session.id] = value
    } else if (session.id === store.currentSessionId && store.todosSessionId === session.id) {
      const value = pendingTodoCount(store.todos)
      if (value > 0) counts[session.id] = value
      localMerged.add(session.id)
    }
  }
  for (const item of loadOfflineTodos(storageDeviceId())) {
    if (!item.sessionId || localMerged.has(item.sessionId)) continue
    counts[item.sessionId] = (counts[item.sessionId] || 0) + 1
  }
  store.todoCounts = counts
}

function offlineTodosFor(sessionId) {
  const key = String(sessionId || '')
  if (!key) return []
  return loadOfflineTodos(storageDeviceId()).filter((item) => item.sessionId === key)
}

function offlineTodoRow(item) {
  return {
    id: item.id,
    text: item.text,
    status: 'pending',
    createdAt: item.createdAt,
    sentAt: 0,
    sentRunId: '',
    sentQueueId: '',
    source: 'phone',
    offline: true
  }
}

/** 把电脑端返回的待办与手机上尚未同步的待办合并，离线条目始终保留。 */
function mergeTodoRows(sessionId, rows) {
  const pendingOffline = offlineTodosFor(sessionId)
  const offlineIds = new Set(pendingOffline.map((item) => item.id))
  const base = (Array.isArray(rows) ? rows : [])
    .filter((item) => item && typeof item.id === 'string')
    .map((item) => ({ ...item, offline: offlineIds.has(item.id) }))
  const known = new Set(base.map((item) => item.id))
  for (const item of pendingOffline) {
    if (!known.has(item.id)) base.push(offlineTodoRow(item))
  }
  return base
}

function applyTodoRows(sessionId, rows) {
  const merged = mergeTodoRows(
    sessionId,
    (Array.isArray(rows) ? rows : []).map((item) => normalizeTodo(item)).filter(Boolean)
  )
  store.todos = merged
  store.todosSessionId = sessionId
  const count = pendingTodoCount(merged)
  setTodoCount(sessionId, count)
  const session = store.sessions.find((item) => item.id === sessionId)
  if (session) {
    session.todoCount = count
    session.todoPendingCount = count
  }
  todoFactsAt[sessionId] = Date.now()
  saveTodosCache(storageDeviceId(), sessionId, merged)
}

/** 服务端推送的待办清单：当前会话直接替换，其它会话只更新角标。 */
function applyTodoEvent(sessionId, todos) {
  const rows = (Array.isArray(todos) ? todos : [])
    .map((item) => normalizeTodo(item))
    .filter(Boolean)
  if (sessionId === store.currentSessionId) {
    applyTodoRows(sessionId, rows)
    return
  }
  const merged = mergeTodoRows(sessionId, rows)
  const count = pendingTodoCount(merged)
  setTodoCount(sessionId, count)
  const session = store.sessions.find((item) => item.id === sessionId)
  if (session) {
    session.todoCount = count
    session.todoPendingCount = count
  }
  todoFactsAt[sessionId] = Date.now()
  saveTodosCache(storageDeviceId(), sessionId, merged)
}

function addOfflineTodo(sessionId, text) {
  const deviceId = storageDeviceId()
  const pending = loadOfflineTodos(deviceId)
  if (pending.length >= OFFLINE_TODO_LIMIT) {
    toast(t("离线待办最多暂存 {v1} 条，请联网同步后再添加", { v1: OFFLINE_TODO_LIMIT }), 'none', 3500)
    return false
  }
  const item = {
    id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    sessionId,
    text,
    createdAt: Date.now()
  }
  saveOfflineTodos(deviceId, [...pending, item])
  applyTodoRows(sessionId, [...store.todos, offlineTodoRow(item)])
  toast(t("已离线保存待办，联网后自动同步"))
  return true
}

export async function loadTodos(sessionId = store.currentSessionId) {
  const key = String(sessionId || '')
  if (!key) return
  const token = ++todosToken
  const requestedAt = Date.now()
  const deviceId = storageDeviceId()
  const cached = mergeTodoRows(key, loadTodosCache(deviceId, key))
  if (store.currentSessionId === key) {
    if (cached.length || store.todosSessionId !== key) {
      store.todos = cached
      store.todosSessionId = key
    }
    store.todosLoading = false
  }
  if (!todosOnline()) return
  store.todosLoading = true
  try {
    const data = await request('todos.list', { sessionId: key })
    if (token !== todosToken || store.currentSessionId !== key) return
    // 请求发出后本地又添加/发送/收到了待办事件：不要让这份旧清单覆盖新状态。
    if ((todoFactsAt[key] || 0) > requestedAt) return
    applyTodoRows(key, data?.todos)
  } catch {
    // 待办读取失败不影响对话；继续显示本地缓存，下一次打开会话或刷新时会重试。
  } finally {
    if (token === todosToken) store.todosLoading = false
  }
}

/**
 * 首页「全部待办」：按会话汇总待办。
 * 先给出本地缓存和离线待办，联网时再逐个会话向电脑端补齐；
 * 不碰当前会话的 store.todos，避免首页看了一眼就打断对话页正在编辑的清单。
 */
export async function loadPendingTodosBySession() {
  const deviceId = storageDeviceId()
  const ids = []
  for (const session of store.sessions) {
    if (!session?.id) continue
    // 离线待办只会进 todoCounts，不会写进会话的 todoPendingCount，两边取大值。
    const count = Math.max(
      Number(session.todoPendingCount ?? session.todoCount) || 0,
      Number(store.todoCounts[session.id]) || 0
    )
    if (count > 0) ids.push(session.id)
  }
  const rowsBySession = new Map()
  for (const sessionId of ids) {
    rowsBySession.set(
      sessionId,
      mergeTodoRows(
        sessionId,
        loadTodosCache(deviceId, sessionId)
          .map((item) => normalizeTodo(item))
          .filter(Boolean)
      )
    )
  }
  if (todosOnline()) {
    await Promise.allSettled(
      ids.map(async (sessionId) => {
        try {
          const data = await request('todos.list', { sessionId })
          const rows = mergeTodoRows(
            sessionId,
            (Array.isArray(data?.todos) ? data.todos : [])
              .map((item) => normalizeTodo(item))
              .filter(Boolean)
          )
          rowsBySession.set(sessionId, rows)
          saveTodosCache(deviceId, sessionId, rows)
          const count = pendingTodoCount(rows)
          setTodoCount(sessionId, count)
          const session = store.sessions.find((item) => item.id === sessionId)
          if (session) {
            session.todoCount = count
            session.todoPendingCount = count
          }
        } catch {
          // 单个会话读取失败时保留本地缓存，不影响其它会话的待办。
        }
      })
    )
  }
  return ids.map((sessionId) => ({ sessionId, rows: rowsBySession.get(sessionId) || [] }))
}

/** 把断网时暂存的待办按创建顺序补发到电脑端。 */
export async function syncOfflineTodos() {
  const deviceId = storageDeviceId()
  if (!deviceId || offlineSyncRunning || !todosOnline()) return false
  const initial = loadOfflineTodos(deviceId)
  if (!initial.length) return false
  offlineSyncRunning = true
  let synced = 0
  try {
    for (const item of initial) {
      if (!todosOnline()) break
      try {
        const data = await client.request('todos.add', {
          sessionId: item.sessionId,
          text: item.text,
          // 断线重试时电脑端按这个 ID 去重，避免同一条离线待办补发两次。
          clientId: item.id
        })
        const remaining = loadOfflineTodos(deviceId).filter((entry) => entry.id !== item.id)
        saveOfflineTodos(deviceId, remaining)
        // 电脑端返回新增的待办；没有返回时用本地缓存兜底。
        const rows = Array.isArray(data?.todos)
          ? data.todos
          : [
              ...loadTodosCache(deviceId, item.sessionId).filter(
                (entry) => entry.id !== item.id
              ),
              data?.todo
            ].filter(Boolean)
        saveTodosCache(deviceId, item.sessionId, mergeTodoRows(item.sessionId, rows))
        if (store.currentSessionId === item.sessionId) {
          applyTodoRows(item.sessionId, rows)
        } else {
          setTodoCount(
            item.sessionId,
            pendingTodoCount(mergeTodoRows(item.sessionId, rows))
          )
        }
        synced += 1
      } catch {
        // 网络再次中断时保留剩余条目，下次连接继续同步。
        break
      }
    }
  } finally {
    offlineSyncRunning = false
  }
  if (synced > 0) toast(t("已同步 {v1} 条离线待办", { v1: synced }))
  return synced > 0
}

export async function addTodo(text) {
  const sessionId = store.currentSessionId
  const value = String(text || '').trim()
  if (!sessionId || !value || store.todoBusy) return false
  if (!todosOnline()) return addOfflineTodo(sessionId, value)
  store.todoBusy = true
  try {
    await request('todos.add', { sessionId, text: value })
    await loadTodos(sessionId)
    return true
  } catch (error) {
    // 请求途中断网时同样落本地，避免用户输入的待办丢失。
    if (!todosOnline()) return addOfflineTodo(sessionId, value)
    toast(error?.message || t("添加待办失败"), 'none', 3000)
    return false
  } finally {
    store.todoBusy = false
  }
}

/** 修改待办内容；只改文字，不发送。 */
export async function updateTodo(todoId, text) {
  const sessionId = store.currentSessionId
  const value = String(text || '').trim()
  if (!sessionId || !todoId || !value || store.todoBusy) return false
  const todo = store.todos.find((item) => item?.id === todoId)
  if (!todo) return false
  if (todo.offline) {
    // 尚未同步的待办只维护本地副本，联网补发时会带上新内容。
    const deviceId = storageDeviceId()
    const pending = loadOfflineTodos(deviceId).map((item) =>
      item.id === todoId ? { ...item, text: value } : item
    )
    saveOfflineTodos(deviceId, pending)
    applyTodoRows(
      sessionId,
      store.todos.map((item) => (item.id === todoId ? { ...item, text: value } : item))
    )
    toast(t("待办已更新"))
    return true
  }
  if (!todosOnline()) {
    toast(t("电脑端离线，无法修改待办"), 'none', 3000)
    return false
  }
  store.todoBusy = true
  try {
    await request('todos.update', { sessionId, todoId, text: value })
    await loadTodos(sessionId)
    toast(t("待办已更新"))
    return true
  } catch (error) {
    toast(error?.message || t("修改待办失败"), 'none', 3000)
    return false
  } finally {
    store.todoBusy = false
  }
}

export async function removeTodo(todoId) {
  const sessionId = store.currentSessionId
  if (!sessionId || !todoId || store.todoBusy) return false
  const todo = store.todos.find((item) => item?.id === todoId)
  if (todo?.offline) {
    // 尚未同步的待办只存在于这台手机，直接删掉本地副本即可。
    const deviceId = storageDeviceId()
    saveOfflineTodos(
      deviceId,
      loadOfflineTodos(deviceId).filter((item) => item.id !== todoId)
    )
    applyTodoRows(
      sessionId,
      store.todos.filter((item) => item.id !== todoId)
    )
    return true
  }
  if (!todosOnline()) {
    toast(t("离线时只能删除尚未同步的待办"))
    return false
  }
  store.todoBusy = true
  try {
    await request('todos.remove', { sessionId, todoId })
    await loadTodos(sessionId)
    return true
  } catch (error) {
    toast(error?.message || t("删除待办失败"), 'none', 3000)
    return false
  } finally {
    store.todoBusy = false
  }
}

export async function clearSentTodos() {
  const sessionId = store.currentSessionId
  if (!sessionId || store.todoBusy) return false
  if (!todosOnline()) {
    toast(t("离线时无法清理已发送的待办"))
    return false
  }
  store.todoBusy = true
  try {
    await request('todos.clearSent', { sessionId })
    await loadTodos(sessionId)
    return true
  } catch (error) {
    toast(error?.message || t("清理待办失败"), 'none', 3000)
    return false
  } finally {
    store.todoBusy = false
  }
}

/** 待办真正提交后，像手动发送一样把指令补进对话。 */
function applyTodoSendResult(sessionId, prompt, data) {
  if (!data || data.queued) {
    if (data?.queued) void refreshQueue()
    return
  }
  if (sessionId !== store.currentSessionId) return
  pushMessage({
    id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    role: 'user',
    blocks: [{ type: 'text', text: prompt }],
    timestamp: new Date().toISOString()
  })
  store.streamRunId = ''
  store.streamText = ''
}

export async function sendTodo(todoId) {
  const sessionId = store.currentSessionId
  const todo = store.todos.find((item) => item?.id === todoId)
  if (!sessionId || !todo || todo.status !== 'pending' || store.todoBusy) return false
  if (todo.offline) {
    toast(t("这条待办还没同步到电脑，联网后会自动同步"))
    return false
  }
  if (!todosOnline()) {
    toast(t("电脑端离线，待办已保存在手机上"))
    return false
  }
  store.todoBusy = true
  try {
    const data = await request('todos.send', { sessionId, todoId }, LONG_TIMEOUT)
    applyTodoSendResult(sessionId, todo.text, data)
    await loadTodos(sessionId)
    if (data?.queued) toast(t("待办已加入排队，当前任务结束后执行"))
    else toast(t("已发送待办"))
    return true
  } catch (error) {
    toast(error?.message || t("发送待办失败"), 'none', 4000)
    return false
  } finally {
    store.todoBusy = false
  }
}

export async function sendAllTodos() {
  const sessionId = store.currentSessionId
  const pending = store.todos.filter((item) => item?.status === 'pending')
  if (!sessionId || !pending.length || store.todoBusy) return false
  if (pending.some((item) => item.offline)) {
    toast(t("有尚未同步的待办，联网后会自动同步再发送"))
    return false
  }
  if (!todosOnline()) {
    toast(t("电脑端离线，待办已保存在手机上"))
    return false
  }
  store.todoBusy = true
  try {
    const data = await request('todos.sendAll', { sessionId }, LONG_TIMEOUT)
    const sent = Number(data?.sent) || 0
    const failed = Number(data?.failed) || 0
    await loadTodos(sessionId)
    void refreshQueue()
    if (failed > 0) {
      toast(t("已发送 {v1} 条，{v2} 条未发送；请稍后重试", { v1: sent, v2: failed }), 'none', 5000)
    } else {
      toast(t("已发送 {v1} 条待办", { v1: sent }))
    }
    return true
  } catch (error) {
    toast(error?.message || t("发送待办失败"), 'none', 4000)
    return false
  } finally {
    store.todoBusy = false
  }
}

export function visibleQueue(sessionId) {
  if (!Array.isArray(store.queue)) return []
  if (!sessionId) return []
  return store.queue.filter((item) => item.sessionId === sessionId)
}

/**
 * 「用 Pilot 改造这个应用」：应用目录只有电脑端知道（用户主目录下的 apps/<id>），
 * 所以路径与开场白都由 `apps.chat` 算好交回来——手机端不传路径，否则等于
 * 让手机指定任意目录当工作区。电脑端顺手把该目录登记成工作区（不切走桌面），
 * 这里刷新一次工作区列表，再开一个预填开场白的新对话。
 *
 * 返回工作区路径，页面只负责跳转到聊天页。
 */
export async function startAppChat(pluginId) {
  const id = String(pluginId || '').trim()
  if (!id) throw new Error(t("没有指定要改造哪个应用"))
  const data = await request('apps.chat', { pluginId: id }, LONG_TIMEOUT)
  const record = data && typeof data === 'object' ? data : {}
  const path = String(record.workspacePath || record.app?.dir || '').trim()
  if (!path) throw new Error(t("电脑端没有返回应用目录，先更新电脑端再试"))
  // 电脑端刚登记完工作区：不重读的话，新会话所属的目录在手机端列表里还不存在。
  await refreshSessions(true)
  startNewChat(path, String(record.prompt || ''))
  return path
}

export function startNewChat(cwd, prompt = '') {
  store.currentSessionId = ''
  store.currentSession = null
  store.messages = []
  store.messageIds = {}
  store.historyBefore = null
  store.focusMessageId = ''
  store.historyNewer = false
  resetStream()
  // 新任务还没有会话 ID，先清掉上一个任务的待办，避免首条消息发出后
  // 待办面板短暂显示同目录其他任务的清单。
  todosToken += 1
  store.todos = []
  store.todosSessionId = ''
  store.todosLoading = false
  scheduledToken += 1
  store.scheduled = []
  store.scheduledSessionId = ''
  store.scheduledLoading = false
  scheduledAllToken += 1
  scheduledAllInFlight = null
  store.scheduledAllGroups = []
  store.scheduledAllAt = ''
  // 源码改造等入口可以预填第一句，用户仍可改完再发。
  // 带上电脑端的工作区显示名：聊天页顶部副标题要用它，而不是目录末段。
  store.newChat = {
    cwd: cwd || '',
    title: t("新对话"),
    prompt: String(prompt || ''),
    workspaceName: workspaceNameOf(cwd)
  }
}

/* ------------------------------------------------------------------ */
/* 远程 Pilot 管理（控制端）                                            */
/* ------------------------------------------------------------------ */

/** 旧版电脑端不认识 remote.* 操作：当作「不支持」而不是报错。 */
function unsupportedRemote(error) {
  const message = error instanceof Error ? error.message : String(error || '')
  return (
    message.includes('不支持该操作') ||
    message.includes('远程节点不支持') ||
    // 电脑端没注入 remote 服务（pilot serve 等）时的明确提示。
    message.includes('不支持在手机上管理远程')
  )
}

/** 用最新视图替换（或追加）列表里的同一台主机，页面无需整表重拉。 */
function applyRemoteHost(view) {
  const host = normalizeRemoteHost(view)
  if (!host) return null
  const list = Array.isArray(store.remoteHosts) ? store.remoteHosts.slice() : []
  const index = list.findIndex((item) => item.id === host.id)
  if (index === -1) list.push(host)
  else list[index] = host
  store.remoteHosts = list
  return host
}

async function withRemoteBusy(id, task) {
  const busyId = String(id || '')
  store.remoteBusyId = busyId
  try {
    return await task()
  } catch (error) {
    if (unsupportedRemote(error)) store.remoteSupported = false
    throw error
  } finally {
    if (store.remoteBusyId === busyId) store.remoteBusyId = ''
  }
}

/** 读远程主机列表与「已允许反控本机」的对端列表。 */
export async function loadRemotePilots() {
  if (!client?.isConnected()) throw new Error(t('尚未连接电脑'))
  store.remoteLoading = true
  store.remoteError = ''
  try {
    const hostsData = await request('remote.hosts')
    store.remoteHosts = normalizeRemoteHostList(hostsData)
    try {
      const peersData = await request('remote.reversePeers')
      store.remotePeers = normalizeReversePeerList(peersData)
    } catch {
      // 反控对端是附加信息：旧电脑端没有它不阻塞主机列表。
      if (!Array.isArray(store.remotePeers)) store.remotePeers = []
    }
    store.remoteSupported = true
    return store.remoteHosts
  } catch (error) {
    if (unsupportedRemote(error)) {
      store.remoteSupported = false
      store.remoteHosts = null
    }
    store.remoteError = String(error?.message || error || '')
    throw error
  } finally {
    store.remoteLoading = false
  }
}

/** 粘贴接入码接入另一台电脑：linkText 来自对方电脑的「手机连接」。 */
export async function pairRemotePilot(input) {
  const linkText = String(input?.linkText || '').trim()
  const name = String(input?.name || '').trim()
  if (!linkText) throw new Error(t('请先粘贴对方电脑生成的接入码'))
  store.remotePairBusy = 'link'
  try {
    const view = await request(
      'remote.pair',
      name ? { linkText, name } : { linkText },
      LONG_TIMEOUT
    )
    applyRemoteHost(view)
    store.remoteSupported = true
    return view
  } catch (error) {
    if (unsupportedRemote(error)) store.remoteSupported = false
    throw error
  } finally {
    store.remotePairBusy = ''
  }
}

/** 用对方的唯一码 + 密码接入（对方电脑中继里显示的 6 位码）。 */
export async function pairRemotePilotByCode(input) {
  const code = String(input?.code || '').trim()
  const password = String(input?.password || '').trim()
  const name = String(input?.name || '').trim()
  if (!code || !password) throw new Error(t('请填写唯一码和密码'))
  store.remotePairBusy = 'code'
  try {
    const view = await request(
      'remote.pairCode',
      name ? { code, password, name } : { code, password },
      LONG_TIMEOUT
    )
    applyRemoteHost(view)
    store.remoteSupported = true
    return view
  } catch (error) {
    if (unsupportedRemote(error)) store.remoteSupported = false
    throw error
  } finally {
    store.remotePairBusy = ''
  }
}

export async function connectRemotePilot(id) {
  return withRemoteBusy(id, async () => {
    const view = await request('remote.connect', { id }, LONG_TIMEOUT)
    applyRemoteHost(view)
    return view
  })
}

export async function disconnectRemotePilot(id) {
  return withRemoteBusy(id, async () => {
    const view = await request('remote.disconnect', { id })
    applyRemoteHost(view)
    return view
  })
}

export async function removeRemotePilot(id) {
  return withRemoteBusy(id, async () => {
    const data = await request('remote.remove', { id })
    store.remoteHosts = normalizeRemoteHostList(data)
    return store.remoteHosts
  })
}

/** 改名：空字符串表示恢复显示对方自报的设备名。 */
export async function renameRemotePilot(id, name) {
  return withRemoteBusy(id, async () => {
    const view = await request('remote.rename', {
      id,
      name: String(name || '').trim()
    })
    applyRemoteHost(view)
    return view
  })
}

/** 反控开关：请求对端写 reverse.set，成功后以返回视图回显。 */
export async function setRemotePilotReverse(id, enabled) {
  return withRemoteBusy(id, async () => {
    const view = await request('remote.setReverse', {
      id,
      enabled: enabled === true
    })
    applyRemoteHost(view)
    return view
  })
}

/** 让电脑端在那台机器上打开 SSH 终端；手机只负责提示结果。 */
export async function openRemotePilotSshTerminal(id) {
  return withRemoteBusy(id, () => request('remote.openSshTerminal', { id }, LONG_TIMEOUT))
}

/** 对方没开 SSH 时的修复动作（让对方电脑打开系统设置页）；没有修复动作返回 null。 */
export async function fetchRemotePilotSshFix(id) {
  try {
    return await request('remote.sshFix', { id })
  } catch {
    return null
  }
}

export async function openRemotePilotSshSettings(id) {
  return withRemoteBusy(id, () => request('remote.openSshSettings', { id }, LONG_TIMEOUT))
}

/**
 * 停掉远程主机上正在跑的一条会话（电脑端转发对端 chat.stop）。
 * 成功后再拉一次主机视图：停止后那条会话何时从「线上正在跑」消失由对端决定。
 */
export async function stopRemotePilotSession(hostId, sessionId) {
  const id = String(hostId || '').trim()
  const sid = String(sessionId || '').trim()
  if (!id) throw new Error(t('缺少远程主机'))
  if (!sid) throw new Error(t('缺少要停止的会话'))
  // 不套 withRemoteBusy：旧版电脑端不认识 remote.stopSession 时会回「远程节点不支持」，
  // 套进去会把整个页面降级成「版本较旧」；这里只提示这一动作不支持。
  const busyId = id
  store.remoteBusyId = busyId
  try {
    await request('remote.stopSession', { id, sessionId: sid }, LONG_TIMEOUT)
  } catch (error) {
    if (unsupportedRemote(error)) {
      throw new Error(t('这台电脑的 Pilot 版本较旧，不支持在手机上停止远程会话'))
    }
    throw error
  } finally {
    if (store.remoteBusyId === busyId) store.remoteBusyId = ''
  }
  await loadRemotePilots().catch(() => {})
  return true
}

export function dispose() {
  stopAllClients()
}
