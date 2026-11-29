<template>
  <view class="evolve-loop-panel">
    <view class="el-head">
      <view class="el-heading">
        <text class="el-title">{{ t('自升级循环') }}</text>
        <text class="el-subtitle">
          {{ t('观察 → 工单 → 隔离候选 → 闸门 → 合并 → 发布。循环在电脑上跑，这里只按按钮和看结果。') }}
        </text>
      </view>
      <text class="el-refresh" :class="{ disabled: loading }" @click="reload">
        {{ loading ? t('刷新中…') : t('刷新') }}
      </text>
    </view>

    <view v-if="unsupported" class="el-note warn">
      {{ t('这台电脑的 Pilot 版本较旧，不支持在手机上控制自升级循环。请先在电脑上安装新版 Pilot。') }}
    </view>
    <view v-else-if="!connected" class="el-note warn">
      {{ t('电脑连接已断开，请回到会话页重连后重试。') }}
    </view>

    <template v-else>
      <view v-if="error" class="el-note warn">{{ error }}</view>

      <view v-if="state && !state.available" class="el-note warn">
        {{ sourceNote }}
      </view>

      <!-- 正在跑：一轮可能几十分钟，只看脚本输出的最后几行。 -->
      <view v-if="state && state.running" class="el-card running">
        <view class="el-card-head">
          <text class="el-card-title">{{ t('正在跑：{v1}', { v1: actionLabel(state.running) }) }}</text>
          <text class="el-running-dot"></text>
        </view>
        <scroll-view class="el-tail" scroll-y>
          <text class="el-tail-text">{{ tailText }}</text>
        </scroll-view>
        <text class="el-hint">{{ t('可以离开这一页，跑完会在候选列表里出现结果。') }}</text>
      </view>

      <!-- 上一次跑完的结果：退出码非 0 要让人看到原因，而不是只有一个「没变化」的列表。 -->
      <view v-if="lastRun && !state?.running" class="el-card">
        <view class="el-card-head">
          <text class="el-card-title">{{ t('上一次：{v1}', { v1: actionLabel(lastRun.action) }) }}</text>
          <text class="el-badge" :class="lastRun.code === 0 ? 'ok' : 'warn'">
            {{ lastRun.code === 0 ? t('成功') : t('退出码 {v1}', { v1: lastRun.code ?? '?' }) }}
          </text>
        </view>
        <scroll-view class="el-tail short" scroll-y>
          <text class="el-tail-text">{{ lastRunText }}</text>
        </scroll-view>
      </view>

      <!-- 三个按钮就是全部操作：开始 / 发布 / 取消。阈值、题库与样本量都不在界面上。 -->
      <view class="el-card">
        <view class="el-card-head">
          <view class="el-heading">
            <text class="el-card-title">{{ t('自升级') }}</text>
            <text class="el-hint">{{ t('点「开始」就不用再管了，跑完会给你发邮件。') }}</text>
          </view>
        </view>
        <view class="el-actions">
          <button
            class="btn primary small-btn"
            :disabled="busy !== '' || !state?.available || Boolean(state?.running)"
            @click="startRound"
          >{{ t('开始') }}</button>
          <button
            class="btn small-btn"
            :disabled="busy !== '' || !activeId || Boolean(state?.running)"
            @click="askRelease(activeCandidate)"
          >{{ t('发布') }}</button>
          <button
            class="btn ghost small-btn danger-btn"
            :disabled="busy !== '' || !activeId || Boolean(state?.running)"
            @click="askCancel(activeCandidate)"
          >{{ t('取消') }}</button>
        </view>
        <text class="el-hint">
          {{ t('「开始」自己跑完：收集素材 → 整理提案 → 隔离候选 → 写改动 → 判定优劣。素材来自会话资源、反思、执行过程与复盘、升级记录、自检内视与源码；跑完候选落在 pilot-日期 分支上，随时能看。') }}
        </text>
      </view>

      <!-- 这一轮的进度：桌面与手机读同一份 pipeline，六个节点自己往前走。 -->
      <view v-if="pipeline" class="el-card" :class="pipeline.phase">
        <view class="el-card-head">
          <text class="el-card-title">{{ t('这一轮的进度') }}</text>
          <text class="el-badge" :class="phaseTone">{{ phaseLabel }}</text>
        </view>
        <view class="el-stages">
          <text
            v-for="stage in pipeline.stages"
            :key="stage.key"
            class="el-stage"
            :class="stage.status"
          >{{ stage.label }}</text>
        </view>
        <text class="el-hint">{{ pipeline.note }}</text>
        <text v-if="activeBranch" class="el-hint">{{ t('改动落在分支 {v1}：不发布也不会丢，随时能看。', { v1: activeBranch }) }}</text>
        <view v-if="pipeline.sources && pipeline.sources.length" class="el-scores">
          <text class="el-score-title">{{ t('提案素材来源') }}</text>
          <view v-for="(source, index) in pipeline.sources" :key="index" class="el-score-row">
            <text class="el-score-label">{{ source.label }}</text>
            <text class="el-score-value">{{ source.detail }}</text>
            <text v-for="(sample, at) in source.samples" :key="at" class="el-score-sample">{{ sample }}</text>
          </view>
        </view>
      </view>

      <!-- 主工作区不干净时，合并与发布会把未提交改动混进同一个提交（回退时分不开），
           脚本会 exit 2。手机上不是死路：这里直接能把改动挪开或收成一个提交。 -->
      <view v-if="dirtyWorktree" class="el-note warn">
        <text>
          {{ t('电脑上的主工作区有未提交改动，合并与发布会被挡下（会把它们混进同一个提交）。在手机上就能处理：先把改动挪开，再合并。') }}
        </text>
        <view class="el-dirty-list">
          <text v-for="line in worktreeDirty" :key="line" class="el-dirty-line">{{ line }}</text>
        </view>
        <view class="el-actions">
          <button
            class="btn primary small-btn"
            :disabled="busy !== ''"
            @click="stashWorktree"
          >{{ t('暂存起来') }}</button>
          <button
            class="btn ghost small-btn"
            :disabled="busy !== ''"
            @click="commitWorktree"
          >{{ t('收成一个提交') }}</button>
        </view>
        <text class="el-hint">
          {{ t('「暂存起来」不会丢东西：合并或发布跑完后点下面的「恢复」，改动就回到原样。') }}
        </text>
      </view>

      <!-- 合并前挪开的改动在这里等人收拾，省得忘在电脑上。 -->
      <view v-if="worktreeStashes.length" class="el-note">
        <text>{{ t('主工作区压着 {v1} 份暂存（合并前挪开的改动）。', { v1: worktreeStashes.length }) }}</text>
        <view class="el-dirty-list">
          <text v-for="line in worktreeStashes" :key="line" class="el-dirty-line">{{ line }}</text>
        </view>
        <view class="el-actions">
          <button
            class="btn ghost small-btn"
            :disabled="busy !== ''"
            @click="popWorktree"
          >{{ t('恢复暂存的改动') }}</button>
        </view>
      </view>

      <view class="el-card">
        <view class="el-card-head">
          <view class="el-heading">
            <text class="el-card-title">{{ t('候选') }}</text>
            <text class="el-hint">{{ t('按钮能否点由脚本的迁移表决定，不可用时说明还缺哪一步。') }}</text>
          </view>
        </view>
        <view v-if="!candidates.length" class="el-empty-inline">
          {{ t('还没有候选。点「开始」，Pilot 会自己收集素材、挑一个靶子跑完。') }}
        </view>
        <view v-else class="el-candidates">
          <view v-for="item in candidates" :key="item.id" class="el-candidate">
            <view class="el-candidate-top">
              <text class="el-candidate-id">{{ item.id }}</text>
              <text class="el-badge" :class="statusTone(item.status)">{{ statusLabel(item.status) }}</text>
            </view>
            <text v-if="item.title" class="el-candidate-title">{{ item.title }}</text>
            <view class="el-candidate-meta">
              <text class="el-meta">{{ layerLabel(item.layer) }}</text>
              <text v-if="gateText(item)" class="el-meta">{{ gateText(item) }}</text>
              <text v-if="item.updatedAt" class="el-meta">{{ formatWhen(item.updatedAt) }}</text>
            </view>
            <text v-if="blockText(item)" class="el-block">{{ blockText(item) }}</text>

            <!-- 让人只看五件事：素材从哪来、和现在的版本比多少、特异性题赢没赢、预期效果、怎么退。 -->
            <view v-if="item.sources && item.sources.length" class="el-scores">
              <text class="el-score-title">{{ t('改进素材来源') }}</text>
              <view v-for="(source, index) in item.sources" :key="index" class="el-score-row">
                <text class="el-score-label">{{ source.label }}</text>
                <text class="el-score-value">{{ source.detail }}</text>
                <text
                  v-for="(sample, at) in source.samples"
                  :key="at"
                  class="el-score-sample"
                >{{ sample }}</text>
              </view>
            </view>

            <view v-if="item.compare" class="el-scores">
              <text class="el-score-title">{{ t('与现有版本对比') }}</text>
              <view class="el-score-row">
                <text class="el-score-label">{{ t('通用题通过率') }}</text>
                <text class="el-score-value">{{ rateText(item.compare) }}</text>
              </view>
              <text v-if="item.compare.gained.length" class="el-score-sample gain">
                {{ t('由败转胜：') }}{{ item.compare.gained.join('、') }}
              </text>
              <text v-if="item.compare.regressed.length" class="el-score-sample lose">
                {{ t('由胜转败：') }}{{ item.compare.regressed.join('、') }}
              </text>
            </view>

            <view v-if="item.specific" class="el-scores">
              <text class="el-score-title">{{ t('针对性题（只对本改动有效）') }}</text>
              <view class="el-score-row">
                <text class="el-score-label">{{ t('证明改动生效') }}</text>
                <text class="el-score-value">{{ specificText(item.specific) }}</text>
              </view>
              <text v-if="item.specific.proven.length" class="el-score-sample gain">
                {{ item.specific.proven.join('、') }}
              </text>
              <text v-if="item.specific.failed.length" class="el-score-sample lose">
                {{ t('未过：') }}{{ item.specific.failed.join('、') }}
              </text>
            </view>

            <text v-if="item.effect" class="el-hint">{{ t('预期效果：') }}{{ item.effect }}</text>
            <view class="el-actions wrap">
              <!-- 候选只给两个动作：发布（合并+打包一起做）与取消（放弃这一轮）。 -->
              <button
                v-if="item.id === activeId"
                class="btn primary small-btn"
                :disabled="busy !== '' || Boolean(state?.running)"
                @click="askRelease(item)"
              >{{ t('发布') }}</button>
              <button
                v-if="item.id === activeId || item.canRevert"
                class="btn ghost small-btn danger-btn"
                :disabled="busy !== '' || Boolean(state?.running)"
                @click="askCancel(item)"
              >{{ t('取消') }}</button>
              <button
                v-if="item.id === publishedCandidateId"
                class="btn ghost small-btn danger-btn"
                :disabled="busy !== '' || Boolean(state?.running)"
                @click="askRevert(item)"
              >{{ t('回退这个版本') }}</button>
            </view>
            <text v-if="nextStep(item)" class="el-hint">{{ nextStep(item) }}</text>
            <text v-if="escalationText(item)" class="el-hint">{{ escalationText(item) }}</text>
          </view>
        </view>
      </view>
    </template>

    <!-- 版本对照表：已发布的每一行都在，随时可查「改了什么、成绩如何、怎么退」。 -->
    <view v-if="state" class="el-card">
      <view class="el-card-head">
        <view class="el-heading">
          <text class="el-card-title">{{ t('版本对照') }}</text>
          <text class="el-hint">{{ t('每次确认发布后自动留一行。想退回哪个版本，点那一行的「回退」。') }}</text>
        </view>
      </view>
      <view v-if="!versions.length" class="el-empty-inline">
        {{ t('还没有发布过改进版本。确认发布后这里会出现第一行。') }}
      </view>
      <view v-else class="el-versions">
        <view v-for="item in versions" :key="item.version" class="el-version">
          <view class="el-candidate-top">
            <text class="el-candidate-id">{{ item.version }}</text>
            <text class="el-badge ok">{{ item.date }}</text>
          </view>
          <text v-if="item.title" class="el-candidate-title">{{ item.title }}</text>
          <view class="el-candidate-meta">
            <text v-if="item.general" class="el-meta">{{ t('通用题') }} {{ item.general }}</text>
            <text v-if="item.specific" class="el-meta">{{ t('特异性题') }} {{ item.specific }}</text>
          </view>
          <view class="el-actions wrap">
            <button
              class="btn ghost small-btn danger-btn"
              :disabled="busy !== '' || Boolean(state?.running)"
              @click="askRevertVersion(item)"
            >{{ t('回退') }}</button>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
import { relativeTime } from '../../lib/format.js'
import { t } from '../../lib/i18n.js'
import { evolveAction, init, refreshEvolve, store } from '../../store/index.js'

const STATUS_LABELS = {
  observed: '已观察',
  planned: '已排工单',
  started: '候选树已建',
  guarded: '闸门已过',
  gated: '题库已判',
  reviewed: '待合并',
  'rule-reviewed': '规则层待合并',
  merged: '已合并',
  releasing: '发布中',
  released: '已发布',
  reverted: '已回退',
  rejected: '未通过',
  abandoned: '已放弃'
}

const STATUS_TONES = {
  planned: 'muted',
  started: 'muted',
  guarded: 'muted',
  gated: 'wait',
  reviewed: 'wait',
  'rule-reviewed': 'wait',
  merged: 'ok',
  released: 'ok',
  rejected: 'warn',
  abandoned: 'warn',
  reverted: 'warn'
}

const ACTION_LABELS = {
  start: '跑一轮',
  continue: '继续跑',
  merge: '合并',
  publish: '发布',
  release: '发布',
  pipeline: '开始',
  cancel: '取消',
  revert: '回退',
  escalate: '扩题'
}

/** 流水线的四种行进中状态 + 两种终结：界面上只看到这些词。 */
const PHASE_LABELS = {
  collecting: '收集素材',
  writing: '写改动',
  judging: '判定优劣',
  waiting: '等你发布',
  done: '已完成',
  failed: '没跑完'
}

const PHASE_TONES = {
  collecting: 'wait',
  writing: 'wait',
  judging: 'wait',
  waiting: 'ok',
  done: 'ok',
  failed: 'warn'
}

export default {
  data() {
    return {
      pollTimer: null
    }
  },
  computed: {
    /**
     * 没有源码时给的是「正在自动准备」而不是一条要人去电脑操作的任务。
     * 安装版第一次打开这一页就会开始拉源码，这里只是把进度说出来。
     */
    sourceNote() {
      const source = this.state?.source
      if (source?.note) return source.note
      if (source?.ready && source?.deps && source.deps !== 'ready') {
        return t('源码已就绪，正在装题库要用的依赖，装好前跑题库会失败。')
      }
      return t('这台电脑还没有自升级源码，已自动开始准备（第一次要几分钟）。准备好后按钮会自己变可用，不用去电脑敲命令。')
    },
    store() {
      return store
    },
    state() {
      return store.evolve
    },
    supported() {
      return store.evolveSupported
    },
    unsupported() {
      return store.evolveSupported === false
    },
    connected() {
      return store.connectionState === 'connected'
    },
    loading() {
      return store.evolveLoading === true
    },
    busy() {
      return store.evolveBusy || ''
    },
    error() {
      return store.evolveError || ''
    },
    lastRun() {
      return this.state?.lastRun || null
    },
    candidates() {
      return Array.isArray(this.state?.candidates) ? this.state.candidates : []
    },
    /**
     * 已发布版本的对照表：来自 `pilot/docs/evolve-versions.md`。
     * 新版在前，手机上先看到最近一次改进。
     */
    versions() {
      return Array.isArray(this.state?.versions) ? this.state.versions : []
    },
    worktreeDirty() {
      const dirty = this.state?.worktree?.dirty
      return Array.isArray(dirty) ? dirty : []
    },
    dirtyWorktree() {
      return this.state?.worktree?.clean === false && this.worktreeDirty.length > 0
    },
    /** 压在 git stash 里的改动：合并前挪开的那份，跑完要提醒人恢复。 */
    worktreeStashes() {
      const stashes = this.state?.worktree?.stashes
      return Array.isArray(stashes) ? stashes : []
    },
    tailText() {
      const tail = Array.isArray(this.state?.lastRun?.tail) ? this.state.lastRun.tail : []
      return tail.slice(-40).join('\n') || t('还没有输出…')
    },
    lastRunText() {
      const tail = Array.isArray(this.lastRun?.tail) ? this.lastRun.tail : []
      return tail.slice(-20).join('\n') || t('没有输出')
    },
    pipeline() {
      return this.state?.pipeline || null
    },
    phaseLabel() {
      const phase = this.pipeline?.phase || ''
      return t(PHASE_LABELS[phase] || phase)
    },
    phaseTone() {
      return PHASE_TONES[this.pipeline?.phase || ''] || 'wait'
    },
    /**
     * 「发布 / 取消」作用在哪个候选：「流水线记下的那个」优先，否则取最近一个还能动的。
     * 手机上不让用户选候选，两个按钮得自己知道目标。
     */
    activeCandidate() {
      const pipelineId = this.pipeline?.candidateId
      return (
        this.candidates.find((item) => item.id === pipelineId) ||
        this.candidates.find((item) => !['reverted', 'abandoned', 'released'].includes(item.status)) ||
        null
      )
    },
    activeId() {
      return this.activeCandidate?.id || ''
    },
    activeBranch() {
      const item = this.activeCandidate
      if (!item) return ''
      // 分支名由脚本写入（`pilot-YYYYMMDD`）；只有脚本改造前建的老候选才按旧规则补。
      return item.branch || `evolve/${item.id}`
    },
    /** 已发布、可以整版回退的那个候选（版本对照里另有一行）。 */
    publishedCandidateId() {
      const item = this.candidates.find((entry) => entry.canRevert)
      return item?.id || ''
    }
  },
  watch: {
    connected(next) {
      if (next) void refreshEvolve(true)
    }
  },
  mounted() {
    init()
    void refreshEvolve(true)
    this.startPolling()
  },
  beforeUnmount() {
    this.stopPolling()
  },
  methods: {
    t,
    /**
     * 脚本可能几分钟不吐一行，而结束时的那次广播不可靠（手机可能断连）。
     * 只在「电脑说正在跑」时每 5 秒拉一次状态，跑完就停，不空转。
     */
    startPolling() {
      this.stopPolling()
      this.pollTimer = setInterval(() => {
        if (!this.state?.running) return
        void refreshEvolve(true)
      }, 5000)
    },
    stopPolling() {
      if (this.pollTimer) {
        clearInterval(this.pollTimer)
        this.pollTimer = null
      }
    },
    reload() {
      if (this.loading) return
      void refreshEvolve(true)
    },
    actionLabel(name) {
      return ACTION_LABELS[name] || String(name || '')
    },
    statusLabel(status) {
      return STATUS_LABELS[status] || String(status || '')
    },
    statusTone(status) {
      return STATUS_TONES[status] || 'muted'
    },
    layerLabel(layer) {
      if (layer === 'rule') return t('规则层')
      if (layer === 'code') return t('代码层')
      return String(layer || t('未知层'))
    },
    gateText(item) {
      if (!item?.gateVerdict) return item?.layer === 'rule' ? t('不走题库') : ''
      const verdict = String(item.gateVerdict)
      const label =
        verdict === 'accept'
          ? t('已判比现在强')
          : verdict === 'hold'
            ? t('没分出高低')
            : t('未通过')
      const health = item.healthVerified ? '' : t('（健康未验）')
      return `${label}${health}`
    },
    blockText(item) {
      const blocks = Array.isArray(item?.guardBlocks) ? item.guardBlocks : []
      return blocks.length ? `${t('拦截')}：${blocks.slice(0, 2).join('；')}` : ''
    },
    /** 扩题（加题再判）的真实结果：没跑成就把拦在哪一步原样展示。 */
    escalationText(item) {
      const esc = item?.escalation
      if (!esc) return ''
      // blocked/stopped 都不是结论：原因原样给人看，不能再拼一句「仍是平手」。
      if (esc.verdict === 'blocked') return esc.why || esc.stop || ''
      if (esc.verdict === 'running') return esc.stop || esc.reason || ''
      const where = esc.suite ? `${esc.suite} × ${esc.repeat}` : ''
      const stop = esc.stop || esc.reason || ''
      return [where, stop].filter(Boolean).join('：')
    },
    nextStep(item) {
      if (!item) return ''
      if (item.canMerge) return t('已判比现在强且健康已验证：点上面的「发布」会把它合进主分支并打包发布。')
      if (item.status === 'guarded') {
        // holdHint 由后端按 escalation 真实记录生成：没跑过就说没跑，
        // 不再无条件写「脚本会继续加题」。
        return item.holdHint
          ? t(item.holdHint)
          : t('还没有判高低，等这一轮自己跑完就会填上。')
      }
      if (item.status === 'started' || item.status === 'planned') {
        return t('候选树还没有改动，等「开始」这一链自己走到写改动。')
      }
      return ''
    },
    formatWhen(value) {
      const time = Date.parse(String(value || ''))
      return Number.isFinite(time) ? relativeTime(time) : ''
    },
    /** 通过率前后一比：只给「多少 → 多少（±几点）」，不展示阈值与样本数。 */
    rateText(compare) {
      if (!compare) return ''
      const before = Math.round((Number(compare.beforeRate) || 0) * 100)
      const after = Math.round((Number(compare.afterRate) || 0) * 100)
      const diff = after - before
      const sign = diff > 0 ? `+${diff}` : diff < 0 ? String(diff) : '持平'
      return `${before}% → ${after}%（${sign}）`
    },
    /** 特异性题：几道证明改动真的生效，几道没过。 */
    specificText(specific) {
      if (!specific) return ''
      const total = Number(specific.total) || 0
      const passed = Number(specific.passed) || 0
      const proven = Array.isArray(specific.proven) ? specific.proven.length : 0
      return t('{v1}/{v2} 通过，其中 {v3} 道在旧代码上不成立', { v1: passed, v2: total, v3: proven })
    },
    /**
     * 「开始」：一条链跑到底，进度看上面的节点。
     * 题库大小、重复次数、基线选择全部由脚本自己定，手机上不再给「只建候选」这种开关。
     */
    startRound() {
      return this.run('pipeline', {}, t('已开始：正在搜集素材、排提案，进度会自己往前走'))
    },
    /** 版本对照里点回退：退的是那一行对应的候选的合并提交。 */
    askRevertVersion(item) {
      if (!item?.candidateId) {
        uni.showToast({ title: t('这行是老记录，没有候选 id，只能在电脑上回退'), icon: 'none' })
        return
      }
      const official = item.revert ? `\n\n${item.revert}` : ''
      uni.showModal({
        title: t('回退到 {v1} 之前？', { v1: item.version }),
        content: t('会撤掉版本 {v1} 对应的那一次合并，之后的版本号 +1 重发才能真正换回。', { v1: item.version }) + official,
        confirmText: t('回退'),
        cancelText: t('取消'),
        success: (res) => {
          if (res.confirm) void this.run('revert', { id: item.candidateId })
        }
      })
    },
    /**
     * 「发布」：合进主分支 + 打包上传是一件事。脏工作区不是死路，先 stash 再发布。
     */
    askRelease(item) {
      const id = item?.id || this.activeId
      if (!id) {
        uni.showToast({ title: t('先点「开始」跑一轮，等结论出来再发布'), icon: 'none' })
        return
      }
      if (this.dirtyWorktree) {
        uni.showModal({
          title: t('先暂存改动，再发布？'),
          content: t('主工作区有未提交改动：会先把它们挪进 git stash，再合并进主分支并打包上传，几分钟到十几分钟。发布后在这里点「恢复」就能拿回来。'),
          confirmText: t('暂存后发布'),
          cancelText: t('取消'),
          success: (res) => {
            if (res.confirm) void this.stashThen('release', { id })
          }
        })
        return
      }
      uni.showModal({
        title: t('发布这次升级？'),
        content: t('会把这个候选合进主分支，然后打包并上传安装包，几分钟到十几分钟。发布后版本号 +1，用版本对照里的「回退」能撤掉。'),
        confirmText: t('发布'),
        cancelText: t('取消'),
        success: (res) => {
          if (res.confirm) void this.run('release', { id })
        }
      })
    },
    /** 「取消」：放弃这一轮升级，只删这一轮的候选树与 pilot-日期 分支。 */
    askCancel(item) {
      const id = item?.id || this.activeId
      if (!id) return
      uni.showModal({
        title: t('放弃这次升级？'),
        content: t('会删掉这一轮的候选工作树和 pilot-日期 分支，改动不会进入主分支，也不会发布。'),
        confirmText: t('取消这一轮'),
        cancelText: t('再想想'),
        success: (res) => {
          if (res.confirm) void this.run('cancel', { id }, t('已放弃这一轮升级'))
        }
      })
    },
    askRevert(item) {
      uni.showModal({
        title: t('回退这次合并？'),
        content: t('会 git revert 掉候选 {v1} 的合并提交，并删掉候选树。', { v1: item.id }),
        confirmText: t('回退'),
        cancelText: t('取消'),
        success: (res) => {
          if (res.confirm) void this.run('revert', { id: item.id })
        }
      })
    },
    /** 脏工作区不是死路：先把改动挪进 stash，再接着做原来的动作。 */
    async stashThen(action, params) {
      if (this.busy) return
      try {
        await evolveAction('worktree', { mode: 'stash' })
        await evolveAction(action, params)
        uni.showToast({ title: t('已暂存改动，继续执行'), icon: 'none' })
        void refreshEvolve(true)
      } catch (error) {
        const message = String(error?.message || error || '').slice(0, 200)
        uni.showModal({ title: t('没有执行'), content: message, showCancel: false })
      }
    },
    /** 把主工作区的未提交改动挪进 stash（可恢复）。 */
    stashWorktree() {
      return this.run('worktree', { mode: 'stash' }, t('已挪进暂存，跑完在这里点「恢复」'))
    },
    /** 把未提交改动收成一个普通提交，合并与发布就不用再挡。 */
    commitWorktree() {
      uni.showModal({
        title: t('把主工作区的改动提交？'),
        content: t('会在当前分支生成一个普通提交（消息以 pilot: 开头），之后合并与发布就不会再被挡。'),
        confirmText: t('提交'),
        cancelText: t('取消'),
        success: (res) => {
          if (res.confirm) void this.run('worktree', { mode: 'commit' }, t('已提交'))
        }
      })
    },
    /** 合并或发布跑完后，把挪开的改动放回主工作区。 */
    popWorktree() {
      uni.showModal({
        title: t('恢复暂存的改动？'),
        content: t('会把之前挪开的改动放回主工作区。若与合并后的代码冲突，改动仍留在暂存里，不会丢。'),
        confirmText: t('恢复'),
        cancelText: t('取消'),
        success: (res) => {
          if (res.confirm) void this.run('worktree', { mode: 'pop' }, t('已恢复'))
        }
      })
    },
    async run(action, params, hint) {
      if (this.busy) return
      try {
        await evolveAction(action, params)
        uni.showToast({ title: hint || t('已提交给电脑'), icon: 'none' })
        // worktree 一改，「能不能合并」就变了：立刻拉一次，别让人对着旧状态再点。
        if (action === 'worktree') void refreshEvolve(true)
      } catch (error) {
        const message = String(error?.message || error || '').slice(0, 200)
        uni.showModal({ title: t('没有执行'), content: message, showCancel: false })
      }
    }
  }
}
</script>

<style scoped>
.evolve-loop-panel {
  display: block;
  padding: 0;
}
.el-head {
  display: flex;
  align-items: flex-start;
  gap: 12rpx;
  padding: 4rpx 0 14rpx;
}
.el-heading {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}
.el-title {
  color: var(--text-strong);
  font-size: calc(30rpx * var(--font-scale));
  font-weight: 650;
}
.el-subtitle {
  color: var(--dim);
  font-size: calc(20rpx * var(--font-scale));
  line-height: 1.45;
}
.el-refresh {
  flex: none;
  padding: 8rpx 14rpx;
  border-radius: 12rpx;
  background: var(--surface);
  color: var(--accent-soft);
  font-size: calc(23rpx * var(--font-scale));
}
.el-refresh.disabled {
  color: var(--dim);
  opacity: 0.7;
}
.el-card {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  margin-bottom: 14rpx;
  padding: 16rpx 18rpx;
  border-radius: 16rpx;
  background: var(--surface);
  box-shadow: var(--control-shadow);
}
.el-card.running {
  border-left: 4rpx solid var(--accent);
}
.el-card-head {
  display: flex;
  align-items: center;
  gap: 10rpx;
}
.el-card-title {
  flex: 1;
  min-width: 0;
  color: var(--text-strong);
  font-size: calc(25rpx * var(--font-scale));
  font-weight: 600;
}
.el-running-dot {
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  background: var(--accent);
}
.el-tail {
  max-height: 300rpx;
  padding: 10rpx 12rpx;
  border-radius: 12rpx;
  background: var(--bg, rgba(0, 0, 0, 0.06));
}
.el-tail.short {
  max-height: 220rpx;
}
.el-tail-text {
  font-family: monospace;
  font-size: calc(19rpx * var(--font-scale));
  color: var(--text);
  line-height: 1.4;
  white-space: pre-wrap;
  word-break: break-all;
}
.el-note {
  display: block;
  margin-bottom: 12rpx;
  font-size: calc(21rpx * var(--font-scale));
  line-height: 1.5;
}
.el-note.warn {
  color: var(--warn, #d08b2c);
}
/* 脏文件只给文件名（脚本给的就是 ` M path` 这种短格式），不展开成一大段。 */
.el-dirty-list {
  margin-top: 8rpx;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}
.el-dirty-line {
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: calc(19rpx * var(--font-scale));
  word-break: break-all;
  opacity: 0.85;
}
.el-hint {
  color: var(--dim);
  font-size: calc(20rpx * var(--font-scale));
  line-height: 1.45;
}
.el-empty-inline {
  color: var(--dim);
  font-size: calc(21rpx * var(--font-scale));
  line-height: 1.5;
}
.el-actions {
  display: flex;
  align-items: center;
  gap: 10rpx;
}
.el-actions.wrap {
  flex-wrap: wrap;
  margin-top: 4rpx;
}
.el-badge {
  flex: none;
  padding: 4rpx 10rpx;
  border-radius: 999rpx;
  background: var(--chip-bg, rgba(127, 127, 127, 0.14));
  color: var(--dim);
  font-size: calc(18rpx * var(--font-scale));
}
.el-badge.ok {
  color: var(--accent-soft);
}
.el-badge.warn {
  color: var(--warn, #d08b2c);
}
.el-badge.wait {
  color: var(--accent);
}
.el-candidates {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}
.el-candidate {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  padding: 12rpx 14rpx;
  border-radius: 14rpx;
  background: var(--chip-bg, rgba(127, 127, 127, 0.1));
}
.el-candidate-top {
  display: flex;
  align-items: center;
  gap: 10rpx;
}
.el-candidate-id {
  flex: 1;
  min-width: 0;
  color: var(--text-strong);
  font-size: calc(23rpx * var(--font-scale));
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.el-candidate-title {
  color: var(--text);
  font-size: calc(21rpx * var(--font-scale));
  line-height: 1.45;
}
.el-candidate-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}
.el-meta {
  color: var(--dim);
  font-size: calc(18rpx * var(--font-scale));
}
.el-block {
  color: var(--warn, #d08b2c);
  font-size: calc(19rpx * var(--font-scale));
  line-height: 1.45;
}
/* 评分块：素材来源 / 与现有版本对比 / 针对性题。三块同形，便于纵向扫一眼。 */
.el-scores {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  margin-top: 6rpx;
  padding: 8rpx 10rpx;
  border-radius: 12rpx;
  background: var(--card-bg, rgba(127, 127, 127, 0.06));
}
/* 六个流程节点：只有「开始」一个入口，进度条就是唯一进度表。 */
.el-stages {
  display: flex;
  flex-wrap: wrap;
  gap: 8rpx;
}
.el-stage {
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
  background: var(--chip-bg, rgba(127, 127, 127, 0.12));
  color: var(--dim);
  font-size: calc(18rpx * var(--font-scale));
}
.el-stage.done {
  color: var(--ok, #2f9e63);
}
.el-stage.active {
  color: var(--accent);
  background: var(--chip-bg-strong, rgba(127, 127, 127, 0.22));
}
.el-stage.failed {
  color: var(--warn, #d08b2c);
}
.el-score-title {
  color: var(--text-strong);
  font-size: calc(20rpx * var(--font-scale));
  font-weight: 600;
}
.el-score-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8rpx;
}
.el-score-label {
  color: var(--dim);
  font-size: calc(18rpx * var(--font-scale));
}
.el-score-value {
  color: var(--text);
  font-size: calc(19rpx * var(--font-scale));
}
.el-score-sample {
  color: var(--dim);
  font-size: calc(17rpx * var(--font-scale));
  line-height: 1.5;
  word-break: break-all;
}
.el-score-sample.gain {
  color: var(--ok, #2f9e63);
}
.el-score-sample.lose {
  color: var(--warn, #d08b2c);
}
.el-versions {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}
.el-version {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  padding: 12rpx 14rpx;
  border-radius: 14rpx;
  background: var(--chip-bg, rgba(127, 127, 127, 0.1));
}
.danger-btn {
  color: var(--warn, #d08b2c);
}
.el-sheet {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
  padding: 4rpx 2rpx 12rpx;
}
.el-sheet-row {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}
.el-sheet-label {
  color: var(--dim);
  font-size: calc(20rpx * var(--font-scale));
}
.el-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}
.el-chip {
  padding: 8rpx 16rpx;
  border-radius: 999rpx;
  background: var(--chip-bg, rgba(127, 127, 127, 0.14));
  color: var(--text);
  font-size: calc(21rpx * var(--font-scale));
}
.el-chip.on {
  background: var(--accent);
  color: #fff;
}
</style>
