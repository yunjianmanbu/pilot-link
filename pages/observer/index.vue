<template>
  <!-- 观察者（手机版）：把电脑端右侧的只读观察者面板搬过来。
       它只读一份由电脑端拼出的任务简报，问答也只引用这份材料，不往主会话写消息。
       简报只在用户点刷新时拉取，页面不轮询。 -->
  <view class="page-host" :class="[{ 'theme-light': store.theme === 'light' }, 'accent-' + store.accent, 'btn-scheme-' + store.buttonScheme, 'font-' + store.fontSize, 'contrast-' + store.contrast, 'saturation-' + store.saturation]">
    <view class="cx-content-page">
      <view class="cx-topbar">
        <view class="back" @click="back"><view class="back-arrow"></view></view>
        <text class="cx-title">{{ t('观察者') }}</text>
        <text class="cx-refresh" :class="{ disabled: store.observerLoading }" @click="refresh">
          {{ store.observerLoading ? t('读取中…') : t('刷新') }}
        </text>
      </view>

      <!-- 旧版电脑端不认识 observer.* 时直接说清楚，不显示一片空白。 -->
      <view v-if="store.observerSupported === false" class="card">
        <text class="cx-hint">{{ t('这台电脑的 Pilot 版本较旧，不支持从手机使用观察者。请先在电脑上升级 Pilot。') }}</text>
      </view>

      <template v-else>
        <view class="card">
          <text class="cx-task-title">{{ brief?.title || sessionTitle || t('观察者') }}</text>
          <view class="cx-meta">
            <text class="cx-status" :class="'is-' + status">{{ statusLabel }}</text>
            <text v-if="elapsedText" class="cx-elapsed">{{ t('已运行 {v1}', { v1: elapsedText }) }}</text>
            <text v-if="refreshedText" class="cx-refreshed">{{ t('刷新于 {v1}', { v1: refreshedText }) }}</text>
          </view>
        </view>

        <view v-if="store.observerError" class="cx-error">{{ store.observerError }}</view>

        <view class="card">
          <text class="card-title">{{ t('任务简报') }}</text>
          <text v-if="!brief && !store.observerLoading" class="cx-hint">{{ t('点击刷新查看当前进度，简报不会自动更新') }}</text>
          <text v-if="store.observerLoading && !brief" class="cx-hint">{{ t('正在读取任务简报…') }}</text>
          <template v-if="brief">
            <!-- 一屏先回答三件事：这一轮要做什么、做到第几步、方案走到哪一项。 -->
            <text class="cx-section">{{ t('这一轮的任务') }}</text>
            <text class="cx-instruction">{{ brief.instruction || '—' }}</text>

            <view class="cx-now">
              <text class="cx-pill">{{ progressPill }}</text>
              <text class="cx-now-text">{{ progressText }}</text>
            </view>

            <view v-if="signals.length" class="cx-signals">
              <text v-for="signal in signals" :key="signal.kind" class="cx-signal">{{ signalText(signal) }}</text>
            </view>

            <template v-if="plan">
              <view class="cx-section-head">
                <text class="cx-section">{{ t('它的方案') }}</text>
                <text class="cx-section-count">{{ t('已做 {v1}/{v2} 项', { v1: plan.done, v2: plan.total }) }}</text>
              </view>
              <text v-if="plan.goal" class="cx-note">{{ plan.goal }}</text>
              <view class="cx-plan-bar"><view class="cx-plan-fill" :style="{ width: planPercent + '%' }" /></view>
              <view v-for="(item, index) in plan.items" :key="index" class="cx-plan-item">
                <text class="cx-plan-mark" :class="'is-' + item.status">{{ planMark(item.status) }}</text>
                <text class="cx-plan-text">{{ item.text }}</text>
              </view>
            </template>

            <view v-if="steps.length" class="cx-section-head">
              <text class="cx-section">{{ t('最近的步骤') }}</text>
              <text class="cx-more" @click="stepsOpen = !stepsOpen">
                {{ stepsOpen ? t('收起') : t('共 {v1} 步', { v1: brief.stepCount }) }}
              </text>
            </view>
            <view v-if="steps.length && stepsOpen" class="cx-steps">
              <view v-for="step in steps" :key="step.id" class="cx-step" :class="'is-' + step.status">
                <text class="cx-step-mark">{{ stepMark(step.status) }}</text>
                <view class="cx-step-body">
                  <text class="cx-step-name">{{ stepLabel(step) }}</text>
                  <text v-if="step.error" class="cx-step-error">{{ step.error }}</text>
                </view>
                <text v-if="typeof step.durationMs === 'number'" class="cx-step-time">{{ durationText(step.durationMs) }}</text>
              </view>
            </view>

            <view v-if="brief.priorConclusion">
              <view class="cx-section-head">
                <text class="cx-section">{{ t('上一轮（不是这一轮）') }}</text>
                <text v-if="priorLong" class="cx-more" @click="priorOpen = !priorOpen">
                  {{ priorOpen ? t('收起') : t('展开全文') }}
                </text>
              </view>
              <text v-if="priorLong && !priorOpen" class="cx-note">{{ priorExcerpt }}</text>
              <view v-else class="cx-markdown">
                <view v-for="(part, index) in priorNodes" :key="index" class="cx-md-part">
                  <rich-text v-if="part.kind === 'html'" :nodes="part.nodes" />
                  <text v-else class="cx-md-text">{{ part.text }}</text>
                </view>
              </view>
            </view>

            <view v-if="brief.note">
              <text class="cx-section">{{ brief.status === 'finished' ? t('这一轮的结果') : t('它刚才说') }}</text>
              <text class="cx-note">{{ brief.note }}</text>
            </view>

            <view v-if="todoItems.length">
              <view class="cx-section-head">
                <text class="cx-section">{{ t('还没发的待办') }}</text>
                <text class="cx-section-count">{{ t('共 {v1} 条待办', { v1: brief.todos }) }}</text>
              </view>
              <view v-for="(item, index) in todoItems" :key="index" class="cx-plan-item">
                <text class="cx-plan-text">{{ item.text }}</text>
              </view>
              <text v-if="brief.todos > todoItems.length" class="cx-hint">
                {{ t('还有 {v1} 条没列出', { v1: brief.todos - todoItems.length }) }}
              </text>
            </view>
          </template>
        </view>

        <view class="card">
          <view class="cx-section-head">
            <text class="card-title cx-ask-title">{{ t('问观察者') }}</text>
            <text class="cx-qa-note">{{ t('回答只引用材料，不会进入主会话') }}</text>
          </view>
          <view class="cx-scope">
            <text
              v-for="option in scopeOptions"
              :key="option.id"
              class="cx-scope-option"
              :class="{ active: scope === option.id }"
              @click="changeScope(option.id)"
            >{{ option.label }}</text>
          </view>
          <text class="cx-hint">{{ scopeNote }}</text>

          <view v-if="store.observerAsked.length" class="cx-qa-list">
            <view v-for="item in store.observerAsked" :key="item.id" class="cx-qa-item">
              <text class="cx-qa-question">{{ item.question }}</text>
              <text v-if="item.pending" class="cx-hint">{{ t('观察者正在看简报…') }}</text>
              <text v-else-if="item.error" class="cx-error-text">{{ item.error }}</text>
              <view v-else class="cx-markdown">
                <view v-for="(part, index) in markdownParts(item.answer)" :key="index" class="cx-md-part">
                  <rich-text v-if="part.kind === 'html'" :nodes="part.nodes" />
                  <text v-else class="cx-md-text">{{ part.text }}</text>
                </view>
              </view>
            </view>
          </view>
          <view v-else class="cx-suggestions">
            <text v-for="text in suggestions" :key="text" class="cx-suggestion" @click="ask(text)">{{ text }}</text>
          </view>

          <view class="cx-composer">
            <input
              v-model="question"
              class="cx-input"
              :placeholder="t('问观察者：现在卡在哪？')"
              :maxlength="500"
              confirm-type="send"
              @confirm="ask(question)"
            />
            <text class="cx-send" :class="{ disabled: store.observerAsking || !question.trim() }" @click="ask(question)">
              {{ t('发送问题') }}
            </text>
          </view>
        </view>
      </template>
    </view>
  </view>
</template>

<script>
import { summarizeToolInput } from '../../lib/format.js'
import { t } from '../../lib/i18n.js'
import { renderMarkdown } from '../../lib/markdown.js'
import {
  askObserver,
  clearObserverAsked,
  init,
  loadObserverBrief,
  normalizeObserverScope,
  onAppShow,
  store
} from '../../store/index.js'

const STEP_MARK = { ok: '✓', failed: '✕', interrupted: '—', running: '⟳' }
const PLAN_MARK = { done: '✓', in_progress: '●', pending: '○' }
/** 上一轮结论是模型写的 markdown，超过这个长度就先折起来。 */
const PRIOR_FOLD_CHARS = 160
/** 折叠摘要最多留多少个字。 */
const PRIOR_EXCERPT_CHARS = 140

function durationText(ms) {
  const value = Number(ms)
  if (!Number.isFinite(value) || value < 0) return ''
  if (value < 1_000) return ''
  if (value < 60_000) return `${Math.round(value / 1_000)}s`
  const minutes = Math.floor(value / 60_000)
  const seconds = Math.round((value % 60_000) / 1_000)
  return `${minutes}m ${seconds}s`
}

/** 把模型写的 markdown 压成一段纯文字，用来做折叠时的摘要（与电脑端同口径）。 */
function plainConclusion(markdown) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}[ \t]+/gm, '')
    .replace(/^\s{0,3}>[ \t]?/gm, '')
    .replace(/^\s{0,3}(?:[-*+]|\d+[.)])[ \t]+/gm, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__|~~)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function briefSummary(text, max = PRIOR_EXCERPT_CHARS) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  const stop = flat.search(/[。！？!?]|\.\s/)
  if (stop > 24 && stop <= max) return flat.slice(0, stop + 1)
  return `${flat.slice(0, max)}…`
}

export default {
  data() {
    return {
      sessionId: '',
      workspacePath: '',
      sessionTitle: '',
      question: '',
      stepsOpen: false,
      priorOpen: false,
      now: Date.now(),
      timer: null,
      renderError: ''
    }
  },
  computed: {
    store() {
      return store
    },
    brief() {
      return store.observerBrief
    },
    scope() {
      return normalizeObserverScope(store.observerScope)
    },
    status() {
      return this.brief?.status || 'idle'
    },
    statusLabel() {
      if (this.status === 'running') return t('执行中')
      if (this.status === 'paused') return t('已暂停')
      if (this.status === 'finished') return t('已结束')
      return t('未开始')
    },
    /** 运行中的耗时每秒走一格：本地时钟，不发请求，简报仍是上次刷新那一刻的快照。 */
    elapsedText() {
      if (this.status !== 'running') return ''
      const started = Date.parse(this.brief?.startedAt || '')
      if (!Number.isFinite(started)) return ''
      const ms = (typeof this.brief?.elapsedMs === 'number' ? this.brief.elapsedMs : 0) + (this.now - Number(this.refreshedAt || this.now))
      return durationText(Math.max(ms, this.now - started))
    },
    refreshedAt() {
      return store.observerRefreshedAt || 0
    },
    refreshedText() {
      if (!this.refreshedAt) return ''
      const date = new Date(this.refreshedAt)
      const pad = (value) => String(value).padStart(2, '0')
      return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    },
    steps() {
      return Array.isArray(this.brief?.steps) ? this.brief.steps : []
    },
    plan() {
      const plan = this.brief?.plan
      return plan && Array.isArray(plan.items) && plan.items.length > 0 ? plan : null
    },
    todoItems() {
      return Array.isArray(this.brief?.todoItems) ? this.brief.todoItems : []
    },
    /** 计划类信号已经展开成方案清单，再在顶部重复一句就是噪音。 */
    signals() {
      const list = Array.isArray(this.brief?.signals) ? this.brief.signals : []
      return list.filter((signal) => signal.kind !== 'plan')
    },
    planPercent() {
      const plan = this.plan
      if (!plan || !plan.total) return 0
      return Math.max(0, Math.min(100, Math.round((plan.done / plan.total) * 100)))
    },
    progressPill() {
      const running = this.steps.find((step) => step.status === 'running')
      if (running) {
        // 正在跑的那一步是全轮的第几步：步骤列表只留最后 12 步，截断后靠总步数反推。
        const index = Math.max(1, (this.brief?.stepCount || 0) - (this.steps.length - 1 - this.steps.indexOf(running)))
        return t('第 {v1} 步', { v1: index })
      }
      return this.brief?.stepCount > 0 ? t('已做 {v1} 步', { v1: this.brief.stepCount }) : t('还没动手')
    },
    progressText() {
      const running = this.steps.find((step) => step.status === 'running')
      if (running) return t('正在做：{v1}', { v1: this.stepLabel(running) })
      if (this.status === 'running') {
        return this.brief?.stepCount > 0 ? t('正在等模型回下一步') : t('刚开始，模型还在想第一步要做什么')
      }
      if (this.status === 'paused') {
        return this.brief?.stepCount > 0 ? t('等你点「继续」') : t('已暂停，还没开始动手')
      }
      if (this.status === 'finished') {
        return this.brief?.stepCount > 0 ? t('这一轮做完了') : t('这一轮做完了，没有调用工具')
      }
      return t('还没有开始运行')
    },
    priorLong() {
      const text = String(this.brief?.priorConclusion || '')
      return text.length > PRIOR_FOLD_CHARS
    },
    priorExcerpt() {
      return briefSummary(plainConclusion(String(this.brief?.priorConclusion || '')))
    },
    priorNodes() {
      return this.markdownParts(this.brief?.priorConclusion)
    },
    suggestions() {
      return [t('现在卡在哪？'), t('还差什么才完成？'), t('需要我介入吗？')]
    },
    scopeOptions() {
      return [
        { id: 'run', label: t('最新任务') },
        { id: 'session', label: t('当前会话') },
        { id: 'workspace', label: t('整个工作区') }
      ]
    },
    /** 范围说明：已经拉过对应范围的简报时带上实际读到的数量，否则只说读什么。 */
    scopeNote() {
      const scope = this.scope
      const brief = this.brief
      if (scope === 'run') return t('只读最新一轮任务：本次运行、最近步骤和上一轮结论')
      if (scope === 'session') {
        return brief?.scope === 'session'
          ? t('读整条当前会话：最近 {v1} 轮的指令与结论', { v1: brief.coverage?.runs ?? 0 })
          : t('读整条当前会话：各轮的指令与结论')
      }
      return brief?.scope === 'workspace'
        ? t('读整个工作区：最近 {v1} 条会话的指令与结论', { v1: brief.coverage?.sessions ?? 0 })
        : t('读整个工作区：各会话的标题、指令与结论')
    }
  },
  watch: {
    status(next) {
      this.syncTimer(next)
    }
  },
  onLoad(options) {
    // 初始化失败不能中断 onLoad，否则页面是白板。
    try {
      init()
    } catch (error) {
      console.error('[pilot] 观察者页初始化失败', error)
    }
    this.sessionId = this.decode(options?.sessionId) || store.currentSessionId || ''
    this.workspacePath = this.decode(options?.workspacePath)
    this.sessionTitle = this.decode(options?.title)
    const initial = this.decode(options?.scope)
    store.observerScope = initial ? normalizeObserverScope(initial) : (this.workspacePath ? 'workspace' : 'run')
    clearObserverAsked()
    store.observerBrief = null
    store.observerError = ''
    this.syncTimer('idle')
  },
  onUnload() {
    this.stopTimer()
  },
  onShow() {
    if (!store.pairing) {
      uni.reLaunch({ url: '/pages/pair/index' })
      return
    }
    onAppShow()
  },
  /** 子内容渲染抛错时不要再白屏：把原因写出来，并留返回。 */
  errorCaptured(error) {
    this.renderError = String(error?.message || error || '')
    return false
  },
  methods: {
    t,
    decode(value) {
      if (typeof value !== 'string' || !value) return ''
      try {
        return decodeURIComponent(value)
      } catch {
        return value
      }
    },
    back() {
      try {
        const pages = getCurrentPages()
        if (Array.isArray(pages) && pages.length > 1) {
          uni.navigateBack()
          return
        }
      } catch {
        // ignore
      }
      uni.reLaunch({ url: '/pages/sessions/index' })
    },
    syncTimer(status) {
      if (status === 'running') {
        if (this.timer) return
        this.now = Date.now()
        this.timer = setInterval(() => {
          this.now = Date.now()
        }, 1000)
        return
      }
      this.stopTimer()
    },
    stopTimer() {
      if (this.timer) clearInterval(this.timer)
      this.timer = null
    },
    refresh() {
      if (store.observerLoading) return Promise.resolve(null)
      return loadObserverBrief(this.sessionId, this.scope, this.workspacePath)
    },
    /** 切范围：旧范围的问答列表作废，已经拉过简报时顺手按新范围重读一次。 */
    async changeScope(next) {
      const scope = normalizeObserverScope(next)
      if (scope === this.scope) return
      store.observerScope = scope
      clearObserverAsked()
      store.observerBrief = null
      store.observerError = ''
      if (store.observerSupported !== false) await this.refresh()
    },
    async ask(raw) {
      const text = String(raw || '').trim()
      if (!text || store.observerAsking) return
      this.question = ''
      try {
        await askObserver(text, this.sessionId, this.scope, this.workspacePath)
      } catch (error) {
        uni.showToast({
          title: error instanceof Error ? error.message : String(error || t('提问失败')),
          icon: 'none'
        })
      }
    },
    stepMark(status) {
      return STEP_MARK[status] || '·'
    },
    planMark(status) {
      return PLAN_MARK[status] || '○'
    },
    stepLabel(step) {
      const name = String(step?.name || '')
      const label = summarizeToolInput(name, step?.args || {})
      return label || name || t('这一轮的任务')
    },
    durationText(ms) {
      return durationText(ms)
    },
    signalText(signal) {
      switch (signal.kind) {
        case 'failure':
          return signal.label
            ? t('有 {v1} 步失败：{v2}', { v1: signal.count ?? 0, v2: signal.label })
            : t('有 {v1} 步失败', { v1: signal.count ?? 0 })
        case 'paused':
          return t('任务已暂停，可以继续')
        case 'stalled':
          return t('已经 {v1} 分钟没有新动作', { v1: signal.count ?? 0 })
        case 'plan':
          return t('计划还有 {v1}/{v2} 项未完成', { v1: signal.count ?? 0, v2: signal.total ?? 0 })
        case 'queue':
          return t('有 {v1} 条排队消息，当前任务结束后发送', { v1: signal.count ?? 0 })
        case 'approval':
          return t('正在等你授权：{v1}', { v1: signal.label ?? '' })
        default:
          return ''
      }
    },
    /** 回答用与聊天页同一套 markdown 渲染，只保留可绘制的节点。 */
    markdownParts(input) {
      const source = String(input || '').trim()
      if (!source) return []
      const nodes = renderMarkdown(source, { theme: store.theme })
      return Array.isArray(nodes) ? [{ kind: 'html', nodes }] : []
    }
  }
}
</script>

<style>
.page-host {
  min-height: 100vh;
  background: var(--page);
  color: var(--text);
  box-sizing: border-box;
}
.cx-content-page {
  padding: calc(var(--status-bar-height) + 20rpx) 28rpx 80rpx;
  box-sizing: border-box;
}
.cx-topbar {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 10rpx 0 26rpx;
}
.cx-topbar .back {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 72rpx;
  height: 72rpx;
  margin-left: -16rpx;
  flex-shrink: 0;
}
.cx-title {
  flex: 1;
  min-width: 0;
  color: var(--text-strong);
  font-size: calc(34rpx * var(--font-scale));
  font-weight: 700;
}
.cx-refresh {
  flex-shrink: 0;
  padding: 12rpx 26rpx;
  border-radius: 999rpx;
  background: var(--accent-soft);
  color: var(--text);
  font-size: calc(26rpx * var(--font-scale));
  font-weight: 600;
}
.cx-refresh.disabled {
  opacity: 0.5;
}
.cx-hint {
  display: block;
  color: var(--muted);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.6;
}
.cx-task-title {
  display: block;
  color: var(--text-strong);
  font-size: calc(30rpx * var(--font-scale));
  font-weight: 700;
  line-height: 1.4;
  word-break: break-word;
}
.cx-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14rpx;
  margin-top: 14rpx;
}
.cx-status {
  padding: 4rpx 16rpx;
  border-radius: 999rpx;
  background: var(--surface-2);
  color: var(--muted);
  font-size: calc(22rpx * var(--font-scale));
}
.cx-status.is-running {
  background: var(--accent-soft);
  color: var(--text);
}
.cx-status.is-paused {
  color: var(--warn, #f5a623);
}
.cx-elapsed,
.cx-refreshed {
  color: var(--dim);
  font-size: calc(22rpx * var(--font-scale));
}
.cx-error {
  margin-bottom: var(--card-gap);
  padding: 18rpx 22rpx;
  border-radius: var(--card-radius-sm, 16rpx);
  background: var(--surface);
  color: var(--danger);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.5;
  word-break: break-word;
}
.cx-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-top: 26rpx;
}
.cx-section {
  display: block;
  margin-top: 26rpx;
  color: var(--text-strong);
  font-size: calc(26rpx * var(--font-scale));
  font-weight: 600;
}
.cx-section-head .cx-section {
  margin-top: 0;
}
.cx-section-count {
  flex-shrink: 0;
  color: var(--dim);
  font-size: calc(22rpx * var(--font-scale));
}
.cx-more {
  flex-shrink: 0;
  color: var(--accent);
  font-size: calc(24rpx * var(--font-scale));
}
.cx-instruction,
.cx-note {
  display: block;
  margin-top: 10rpx;
  color: var(--text);
  font-size: calc(25rpx * var(--font-scale));
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}
.cx-now {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12rpx;
  margin-top: 18rpx;
}
.cx-pill {
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
  background: var(--accent-soft);
  color: var(--text);
  font-size: calc(22rpx * var(--font-scale));
  font-weight: 600;
}
.cx-now-text {
  flex: 1;
  min-width: 0;
  color: var(--muted);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.5;
  word-break: break-word;
}
.cx-signals {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  margin-top: 16rpx;
}
.cx-signal {
  padding: 12rpx 18rpx;
  border-left: 4rpx solid var(--line);
  border-radius: 0 12rpx 12rpx 0;
  background: var(--surface-2);
  color: var(--text);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.5;
}
.cx-plan-bar {
  margin-top: 14rpx;
  height: 8rpx;
  border-radius: 999rpx;
  background: var(--surface-2);
  overflow: hidden;
}
.cx-plan-fill {
  height: 100%;
  border-radius: 999rpx;
  background: var(--accent);
}
.cx-plan-item {
  display: flex;
  align-items: flex-start;
  gap: 12rpx;
  margin-top: 14rpx;
}
.cx-plan-mark {
  flex-shrink: 0;
  width: 30rpx;
  color: var(--dim);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.5;
}
.cx-plan-mark.is-done {
  color: var(--accent);
}
.cx-plan-text {
  flex: 1;
  min-width: 0;
  color: var(--text);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.5;
  word-break: break-word;
}
.cx-steps {
  margin-top: 12rpx;
}
.cx-step {
  display: flex;
  align-items: flex-start;
  gap: 12rpx;
  padding: 12rpx 0;
  border-bottom: 1rpx solid var(--line);
}
.cx-step-mark {
  flex-shrink: 0;
  width: 30rpx;
  color: var(--dim);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.5;
}
.cx-step.is-ok .cx-step-mark {
  color: var(--accent);
}
.cx-step.is-failed .cx-step-mark {
  color: var(--danger);
}
.cx-step.is-running .cx-step-mark {
  color: var(--warn, #f5a623);
}
.cx-step-body {
  flex: 1;
  min-width: 0;
}
.cx-step-name {
  display: block;
  color: var(--text);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.5;
  word-break: break-word;
}
.cx-step-error {
  display: block;
  margin-top: 6rpx;
  color: var(--danger);
  font-size: calc(22rpx * var(--font-scale));
  line-height: 1.5;
  word-break: break-word;
}
.cx-step-time {
  flex-shrink: 0;
  color: var(--dim);
  font-size: calc(22rpx * var(--font-scale));
  line-height: 1.5;
}
.cx-markdown {
  margin-top: 10rpx;
}
.cx-md-part {
  margin-top: 8rpx;
}
.cx-md-text {
  display: block;
  color: var(--text);
  font-size: calc(25rpx * var(--font-scale));
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}
.cx-ask-title {
  margin-bottom: 0;
}
.cx-section-head .cx-ask-title {
  margin-top: 0;
}
.cx-qa-note {
  flex-shrink: 0;
  color: var(--dim);
  font-size: calc(22rpx * var(--font-scale));
}
.cx-scope {
  display: flex;
  gap: 12rpx;
  margin-top: 18rpx;
  margin-bottom: 12rpx;
}
.cx-scope-option {
  padding: 10rpx 24rpx;
  border-radius: 999rpx;
  background: var(--surface-2);
  color: var(--muted);
  font-size: calc(24rpx * var(--font-scale));
}
.cx-scope-option.active {
  background: var(--accent-soft);
  color: var(--text);
  font-weight: 600;
}
.cx-suggestions {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 20rpx;
}
.cx-suggestion {
  padding: 12rpx 24rpx;
  border-radius: 999rpx;
  background: var(--surface-2);
  color: var(--text);
  font-size: calc(24rpx * var(--font-scale));
}
.cx-qa-list {
  margin-top: 18rpx;
}
.cx-qa-item {
  padding: 18rpx 0;
  border-bottom: 1rpx solid var(--line);
}
.cx-qa-question {
  display: block;
  color: var(--text-strong);
  font-size: calc(25rpx * var(--font-scale));
  font-weight: 600;
  line-height: 1.5;
  word-break: break-word;
}
.cx-error-text {
  display: block;
  margin-top: 8rpx;
  color: var(--danger);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.5;
}
.cx-composer {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-top: 22rpx;
}
.cx-input {
  flex: 1;
  min-width: 0;
  height: var(--btn-h-lg);
  padding: 0 22rpx;
  border-radius: var(--btn-radius);
  background: var(--surface-2);
  color: var(--text);
  font-size: calc(26rpx * var(--font-scale));
}
.cx-send {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: var(--btn-h-lg);
  padding: 0 var(--btn-pad-lg);
  border-radius: var(--btn-radius);
  background: var(--accent);
  color: var(--accent-ink);
  font-size: calc(26rpx * var(--font-scale));
  font-weight: 600;
}
.cx-send.disabled {
  opacity: 0.5;
}
</style>
