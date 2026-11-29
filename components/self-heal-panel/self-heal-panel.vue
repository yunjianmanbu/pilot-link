<template>
  <view class="heal-panel">
    <view class="heal-head">
      <view class="heal-head-main">
        <text class="heal-head-title">{{ t('自愈记录') }}</text>
        <text class="heal-head-sub">{{ headSubtitle }}</text>
      </view>
      <text
        class="heal-head-action"
        :class="{ disabled: loading || !desktopOnline }"
        @click="reload"
      >{{ loading ? t('读取中…') : t('刷新') }}</text>
    </view>

    <view v-if="!desktopOnline" class="heal-empty">
      <text class="heal-empty-title">{{ t('未连接') }}</text>
      <text class="heal-empty-hint">{{ t('连接电脑后，可以在这里查看失败自愈记录。') }}</text>
    </view>
    <view v-else-if="loading && !records.length" class="heal-empty">
      <text class="heal-empty-hint">{{ t('正在读取自愈记录…') }}</text>
    </view>
    <view v-else-if="supported === false" class="heal-empty">
      <text class="heal-empty-title">{{ t('这台电脑的版本不支持自愈记录') }}</text>
      <text class="heal-empty-hint">{{ t('请在电脑上更新 Pilot 后再回来。') }}</text>
    </view>
    <view v-else-if="error" class="heal-empty">
      <text class="heal-empty-title">{{ t('读取失败') }}</text>
      <text class="heal-empty-hint">{{ error }}</text>
    </view>
    <view v-else-if="!records.length" class="heal-empty">
      <text class="heal-empty-title">{{ t('还没有自愈记录') }}</text>
      <text class="heal-empty-hint">
        {{ t('任务失败时 Pilot 会先给出修复方案并等你在电脑或这里确认，确认后才动代码。') }}
      </text>
    </view>

    <template v-else>
      <!-- 待确认排在最前：这是唯一需要动手的一条，其余是给人复盘的历史。 -->
      <view v-if="pending.length" class="heal-card">
        <text class="heal-card-title">{{ t('等你确认') }}</text>
        <view v-for="record in pending" :key="record.id" class="heal-item">
          <view class="heal-item-head">
            <text class="heal-tag" :class="kindClass(record.kind)">{{ kindText(record.kind) }}</text>
            <text class="heal-item-when">{{ timeText(record.at) }}</text>
          </view>
          <text class="heal-item-error">{{ record.error }}</text>
          <text class="heal-item-diagnose">{{ record.diagnose }}</text>
          <view v-if="record.plan && record.plan.length" class="heal-steps">
            <text v-for="(step, index) in record.plan" :key="index" class="heal-step">
              {{ index + 1 }}. {{ step }}
            </text>
          </view>
          <text v-if="record.workspace" class="heal-item-meta">{{ record.workspace }}</text>
          <view class="heal-actions">
            <button
              class="btn heal-btn"
              :disabled="!!action"
              @click="confirmRecord(record)"
            >{{ action === record.id ? t('提交中…') : t('开始修复') }}</button>
            <button
              class="btn ghost heal-btn"
              :disabled="!!action"
              @click="declineRecord(record)"
            >{{ t('忽略') }}</button>
          </view>
        </view>
      </view>

      <view class="heal-card">
        <view class="heal-card-head">
          <text class="heal-card-title">{{ t('历史记录') }}</text>
          <text v-if="done.length" class="heal-card-action" @click="clearAll">
            {{ t('清空记录') }}
          </text>
        </view>
        <view v-for="record in done" :key="record.id" class="heal-item">
          <view class="heal-item-head">
            <text class="heal-tag" :class="kindClass(record.kind)">{{ kindText(record.kind) }}</text>
            <text class="heal-status" :class="statusClass(record.status)">
              {{ statusText(record.status) }}
            </text>
            <text class="heal-item-when">{{ timeText(record.at) }}</text>
          </view>
          <text class="heal-item-error">{{ record.error }}</text>
          <text v-if="record.outcome" class="heal-item-outcome">{{ record.outcome }}</text>
          <text v-if="record.workspace" class="heal-item-meta">{{ record.workspace }}</text>
        </view>
        <text v-if="!done.length" class="heal-item-empty">{{ t('还没有处理过的记录。') }}</text>
      </view>
    </template>
  </view>
</template>

<script>
import { t } from '../../lib/i18n.js'
import { relativeTime } from '../../lib/format.js'
import {
  clearSelfHeal,
  loadSelfHeal,
  resolveSelfHeal,
  store
} from '../../store/index.js'

/**
 * 「自愈记录」面板（只读历史 + 补确认）。
 *
 * 一整条闭环是：电脑上一轮失败 → 主进程做规则诊断并提一份提案 → 用户确认 →
 * 电脑上开一个普通编码会话去改代码并重跑 → 结论回写这条记录。
 * 手机在这里只能看和确认：提案只能由电脑提，修复会话也只能在电脑上跑，
 * 所以面板里没有任何「诊断」或「改代码」的入口。
 *
 * 记录同时是自主优化的素材（`heal.*` 信号），所以历史不折叠，让人能看出
 * 「同一类失败反复修不好」。
 */
const KIND_LABELS = {
  test: () => t('测试失败'),
  build: () => t('构建失败'),
  type: () => t('类型错误'),
  lint: () => t('检查失败'),
  tool: () => t('工具故障'),
  runtime: () => t('运行时错误'),
  unknown: () => t('未知类型')
}

const STATUS_LABELS = {
  pending: () => t('待确认'),
  running: () => t('修复中'),
  healed: () => t('已修好'),
  failed: () => t('没修好'),
  declined: () => t('已忽略'),
  skipped: () => t('未处理')
}

export default {
  name: 'SelfHealPanel',
  props: {
    desktopOnline: { type: Boolean, default: false }
  },
  computed: {
    records() {
      return Array.isArray(store.selfHeal) ? store.selfHeal : []
    },
    pending() {
      return this.records.filter((record) => record.status === 'pending')
    },
    done() {
      return this.records.filter((record) => record.status !== 'pending')
    },
    loading() {
      return store.selfHealLoading
    },
    supported() {
      return store.selfHealSupported
    },
    error() {
      return store.selfHealError
    },
    action() {
      return store.selfHealAction
    },
    headSubtitle() {
      if (!this.desktopOnline) return t('未连接')
      if (this.supported === false) return ''
      if (!this.records.length) return t('还没有自愈记录')
      const waiting = this.pending.length
      return waiting
        ? t('{v1} 条等你确认，{v2} 条已有结论', { v1: waiting, v2: this.done.length })
        : t('{v1} 条已有结论', { v1: this.done.length })
    }
  },
  mounted() {
    if (this.desktopOnline) void loadSelfHeal()
  },
  watch: {
    desktopOnline(online) {
      if (online) void loadSelfHeal()
    }
  },
  methods: {
    t,
    reload() {
      if (!this.desktopOnline || this.loading) return
      void loadSelfHeal()
    },
    kindText(kind) {
      const hit = KIND_LABELS[kind]
      return hit ? hit() : String(kind || '')
    },
    statusText(status) {
      const hit = STATUS_LABELS[status]
      return hit ? hit() : String(status || '')
    },
    kindClass(kind) {
      return `kind-${String(kind || 'unknown')}`
    },
    statusClass(status) {
      return `status-${String(status || 'unknown')}`
    },
    timeText(value) {
      const time = Date.parse(value)
      return Number.isFinite(time) ? relativeTime(time) : ''
    },
    toast(title) {
      try {
        uni.showToast({ title, icon: 'none' })
      } catch {
        // 测试环境没有 uni：不需要提示。
      }
    },
    async confirmRecord(record) {
      if (this.action) return
      const ok = await this.ask(
        t('开始修复？'),
        t('电脑上会开一个普通会话去改代码并重跑验证，改动仍然走审批与检查点。')
      )
      if (!ok) return
      try {
        await resolveSelfHeal(record.id, 'confirm')
        this.toast(t('已开始修复'))
      } catch (error) {
        this.toast(error?.message || t('提交失败'))
      }
    },
    async declineRecord(record) {
      if (this.action) return
      try {
        await resolveSelfHeal(record.id, 'decline')
        this.toast(t('已忽略'))
      } catch (error) {
        this.toast(error?.message || t('提交失败'))
      }
    },
    async clearAll() {
      if (this.action) return
      const ok = await this.ask(t('清空自愈记录？'), t('清空后不能恢复，但不会影响已经修好的代码。'))
      if (!ok) return
      try {
        await clearSelfHeal()
        this.toast(t('已清空'))
      } catch (error) {
        this.toast(error?.message || t('清空失败'))
      }
    },
    /** 用系统确认弹层；没有 uni 时直接返回 true，让测试不依赖界面。 */
    ask(title, content) {
      return new Promise((resolve) => {
        try {
          uni.showModal({
            title,
            content,
            success: (result) => resolve(!!result?.confirm),
            fail: () => resolve(false)
          })
        } catch {
          resolve(true)
        }
      })
    }
  }
}
</script>

<style>
/* 与「反思」「内视」「模块自检」同一套卡片语言：面板级头部 + 一张卡片一件事。 */
.heal-panel {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.heal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16rpx;
  padding: 4rpx 4rpx 0;
}
.heal-head-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}
.heal-head-title {
  color: var(--text-strong);
  font-size: calc(30rpx * var(--font-scale));
  font-weight: 650;
  line-height: 1.3;
}
.heal-head-sub {
  color: var(--dim);
  font-size: calc(22rpx * var(--font-scale));
  line-height: 1.5;
}
.heal-head-action {
  flex: none;
  padding: 8rpx 16rpx;
  border-radius: 999rpx;
  background: var(--surface);
  color: var(--text);
  font-size: calc(22rpx * var(--font-scale));
}
.heal-head-action.disabled {
  color: var(--dim);
}

.heal-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8rpx;
  padding: 48rpx 24rpx;
  background: var(--surface);
  border-radius: 20rpx;
}
.heal-empty-title {
  color: var(--text-strong);
  font-size: calc(26rpx * var(--font-scale));
  font-weight: 600;
}
.heal-empty-hint {
  color: var(--dim);
  font-size: calc(22rpx * var(--font-scale));
  line-height: 1.6;
  text-align: center;
}

.heal-card {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  padding: 20rpx;
  background: var(--surface);
  border-radius: 20rpx;
}
.heal-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}
.heal-card-title {
  color: var(--text-strong);
  font-size: calc(26rpx * var(--font-scale));
  font-weight: 600;
}
.heal-card-action {
  color: var(--dim);
  font-size: calc(22rpx * var(--font-scale));
}

.heal-item {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  padding: 16rpx 0;
  border-top: 1px solid var(--line);
}
.heal-item-head {
  display: flex;
  align-items: center;
  gap: 10rpx;
  flex-wrap: wrap;
}
.heal-tag {
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
  background: var(--surface-2, rgba(127, 127, 127, 0.16));
  color: var(--text);
  font-size: calc(20rpx * var(--font-scale));
}
.heal-tag.kind-type,
.heal-tag.kind-build {
  color: var(--warn, #e0a030);
}
.heal-tag.kind-test {
  color: var(--danger, #e05a4f);
}
.heal-status {
  font-size: calc(20rpx * var(--font-scale));
  color: var(--dim);
}
.heal-status.status-healed {
  color: var(--ok, #4a9d6a);
}
.heal-status.status-failed {
  color: var(--danger, #e05a4f);
}
.heal-item-when {
  margin-left: auto;
  color: var(--dim);
  font-size: calc(20rpx * var(--font-scale));
}
.heal-item-error {
  color: var(--text-strong);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.5;
  word-break: break-word;
}
.heal-item-diagnose,
.heal-item-outcome {
  color: var(--text);
  font-size: calc(22rpx * var(--font-scale));
  line-height: 1.6;
  word-break: break-word;
}
.heal-item-meta {
  color: var(--dim);
  font-size: calc(20rpx * var(--font-scale));
}
.heal-item-empty {
  color: var(--dim);
  font-size: calc(22rpx * var(--font-scale));
  padding: 12rpx 0;
}
.heal-steps {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  padding: 12rpx 16rpx;
  background: var(--surface-2, rgba(127, 127, 127, 0.1));
  border-radius: 14rpx;
}
.heal-step {
  color: var(--text);
  font-size: calc(22rpx * var(--font-scale));
  line-height: 1.6;
}
.heal-actions {
  display: flex;
  gap: 12rpx;
  padding-top: 4rpx;
}
.heal-btn {
  flex: 1;
}
</style>
