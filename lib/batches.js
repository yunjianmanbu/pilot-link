/**
 * 电脑端「分批计划」（plan_batches 工具建出的 BatchPlan）在手机端的归一化与展示行。
 *
 * 数据来自会话的 `batches` 字段，手机端只负责展示，不推进：下一批是电脑端
 * BatchController 在一轮正常结束后自己发的，关掉窗口、退出 App 都不会让计划停住。
 * 空计划统一返回 null，避免界面上出现一条没有内容的「分批 0/0」。
 *
 * 与桌面共享的判据（`src/shared/batches.ts` 的 batchProgress）保持同一口径：
 * 跳过不算完成，正在跑的那一批单独计数。
 */

const BATCH_STATUSES = ['pending', 'running', 'done', 'failed', 'skipped']
const MAX_ITEMS = 40

function cleanText(value, max) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function cleanPages(value) {
  if (!Array.isArray(value)) return []
  const pages = []
  for (const page of value) {
    const name = cleanText(page, 120)
    if (name) pages.push(name)
    if (pages.length >= 120) break
  }
  return pages
}

/**
 * 电脑端的批次计划 → 手机界面使用的字段。
 *
 * 与电脑读盘时的 sanitizeBatchPlan 不同，这里**保留** `running`：手机是在看一台
 * 正在跑的电脑，把运行中读成待跑会让人以为计划停住了。缓存冷启动另有一处把
 * running 归回 pending（`store/index.js` 的 withoutRunState）。
 */
export function normalizeBatchPlan(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return null
  const items = []
  for (const item of raw.items) {
    if (!item || typeof item !== 'object') continue
    const title = cleanText(item.title, 80)
    if (!title) continue
    const status = BATCH_STATUSES.includes(item.status) ? item.status : 'pending'
    items.push({
      id: String(item.id || `batch-${items.length + 1}`),
      index: items.length + 1,
      title,
      pages: cleanPages(item.pages),
      status,
      note: cleanText(item.note, 300),
      // 这一批指定在远程 Pilot 上跑时，电脑端记着 hostId / sessionId；丢了就无法标出「远程」。
      hostId: cleanText(item.hostId, 64),
      sessionId: cleanText(item.sessionId, 64)
    })
    if (items.length >= MAX_ITEMS) break
  }
  if (!items.length) return null
  return {
    id: String(raw.id || 'plan'),
    createdAt: String(raw.createdAt || ''),
    autoAdvance: raw.autoAdvance !== false,
    startOnSettle: raw.startOnSettle === true,
    items
  }
}

/**
 * 进度：总批数、各状态计数、正在跑的批序号（1 起）。
 *
 * `ratio` 只算 done，与电脑端一致；跳过与失败都不算「完成」，
 * 否则头部进度会在有人跳过批次时虚高。
 */
export function batchProgress(plan) {
  const items = plan && Array.isArray(plan.items) ? plan.items : []
  const count = (status) => items.filter((item) => item.status === status).length
  const running = items.find((item) => item.status === 'running') || null
  const done = count('done')
  return {
    total: items.length,
    done,
    failed: count('failed'),
    skipped: count('skipped'),
    pending: count('pending'),
    running: count('running'),
    currentIndex: running ? running.index : 0,
    ratio: items.length > 0 ? done / items.length : 0
  }
}

/** 每批的展示行：状态决定标记与样式，文案由界面用 t() 翻译。 */
export function batchRows(plan) {
  const items = plan && Array.isArray(plan.items) ? plan.items : []
  return items.map((item) => {
    const isDone = item.status === 'done'
    const isActive = item.status === 'running'
    const isFailed = item.status === 'failed'
    const isSkipped = item.status === 'skipped'
    const mark = isDone ? '✓' : isActive ? '' : isFailed ? '!' : isSkipped ? '–' : '○'
    const className = isDone
      ? 'is-done'
      : isActive
        ? 'is-active'
        : isFailed
          ? 'is-failed'
          : isSkipped
            ? 'is-skipped'
            : 'is-pending'
    return {
      key: item.id || `${item.index}-${item.title}`,
      index: item.index,
      title: item.title,
      note: item.note,
      pages: item.pages,
      status: item.status,
      remote: Boolean(item.hostId),
      mark,
      isDone,
      isActive,
      isFailed,
      isSkipped,
      className
    }
  })
}
