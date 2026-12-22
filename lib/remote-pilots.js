/**
 * 「远程 Pilot 管理」手机端的纯逻辑：把电脑端 `remote.*` 返回的视图整理成页面要的字段。
 *
 * 电脑端是唯一的数据源（`RemoteHostView` / `RemoteReversePeer`，见 shared/types.ts），
 * 手机端只负责画出来与发动作，所以这里不掺任何业务判断，只做防御性的字段收敛：
 * 旧版电脑端缺字段时给默认值，绝不把 undefined 渲染成 "undefined"。
 */

const HOST_STATES = ['idle', 'connecting', 'online', 'error']

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function positiveText(value) {
  return value === null || value === undefined ? '' : text(String(value))
}

const RUNNING_LIMIT = 5

/**
 * 远程电脑上正在跑的会话（电脑端 `RemoteHostView.runningSessions`）。
 * 缺 id 的条目没法停止，丢掉；最多保留 5 条，与电脑端 `RUNNING_SESSIONS_LIMIT` 一致。
 */
export function normalizeRunningSessions(raw) {
  if (!Array.isArray(raw)) return []
  const list = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const id = text(item.id)
    if (!id) continue
    list.push({
      id,
      title: text(item.title),
      workspaceName: text(item.workspaceName)
    })
    if (list.length >= RUNNING_LIMIT) break
  }
  return list
}

/** 一台远程电脑（控制端 A 端视角）。缺 id 的记录没有可操作性，直接丢掉。 */
export function normalizeRemoteHost(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = text(raw.id)
  if (!id) return null
  return {
    id,
    deviceId: text(raw.deviceId),
    deviceName: text(raw.deviceName) || text(raw.deviceId) || id,
    relayHost: text(raw.relayHost),
    addedAt: text(raw.addedAt),
    state: HOST_STATES.includes(raw.state) ? raw.state : 'idle',
    kind: raw.kind === 'cli' ? 'cli' : 'desktop',
    reverse: raw.reverse === true,
    error: text(raw.error),
    connectedAt: text(raw.connectedAt),
    runningSessions: normalizeRunningSessions(raw.runningSessions)
  }
}

/** `remote.hosts` 返回数组；兜一层 `{ hosts: [...] }`，防止以后协议改成包一层的对象。 */
export function normalizeRemoteHostList(payload) {
  const list = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.hosts)
      ? payload.hosts
      : []
  const seen = new Set()
  const rows = []
  for (const item of list) {
    const host = normalizeRemoteHost(item)
    if (!host || seen.has(host.id)) continue
    seen.add(host.id)
    rows.push(host)
  }
  return rows
}

/** 反控对端：别的 Pilot 连到本机并允许本机反向控制它。 */
export function normalizeReversePeer(raw) {
  if (!raw || typeof raw !== 'object') return null
  const phoneId = text(raw.phoneId)
  if (!phoneId) return null
  return {
    phoneId,
    name: text(raw.name) || text(raw.deviceName) || phoneId,
    online: raw.online === true,
    pairedAt: positiveText(raw.pairedAt),
    lastSeen: raw.lastSeen ? positiveText(raw.lastSeen) : ''
  }
}

export function normalizeReversePeerList(payload) {
  const list = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.peers)
      ? payload.peers
      : []
  return list.map(normalizeReversePeer).filter(Boolean)
}

export function hostOnline(host) {
  return Boolean(host) && host.state === 'online'
}
