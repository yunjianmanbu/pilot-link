<template>
  <!-- 超级 Pilot（手机版）：电脑主引擎故障时的应急修复通道。
       手机只负责看状态、发指令、点抢救；真正的应急引擎跑在电脑上，与电脑端窗口共用同一个实例。 -->
  <view class="page super-page content-page" :class="[{ 'theme-light': store.theme === 'light' }, 'accent-' + store.accent, 'btn-scheme-' + store.buttonScheme, 'font-' + store.fontSize, 'contrast-' + store.contrast, 'saturation-' + store.saturation]">
    <view class="topbar">
      <view class="back" @click="back"><view class="back-arrow"></view></view>
      <text class="title">{{ t('超级 Pilot') }}</text>
      <text class="super-refresh" @click="reload">{{ store.superLoading ? t('读取中…') : t('刷新') }}</text>
    </view>

    <view v-if="store.superSupported === false" class="card">
      <text class="super-hint">{{ t('这台电脑的 Pilot 版本较旧，不支持从手机使用超级 Pilot。请先在电脑上升级 Pilot。') }}</text>
    </view>

    <template v-else>
      <view class="card">
        <view class="card-head">
          <text class="card-title">{{ t('状态') }}</text>
          <text class="card-head-action" :class="{ 'super-running': running }">{{ stateText }}</text>
        </view>
        <text class="super-hint">{{ t('电脑上的主引擎卡住、界面打不开时，超级 Pilot 用独立的引擎和会话读取情况并修复；它不依赖主引擎，所以主引擎坏了也能用。') }}</text>
        <view v-if="!online" class="row">
          <text class="label">{{ t('连接') }}</text>
          <text class="value small warn">{{ t('未连接电脑') }}</text>
        </view>
        <view class="row">
          <text class="label">{{ t('模型') }}</text>
          <text class="value small">{{ status?.model || '—' }}</text>
        </view>
        <view class="row">
          <text class="label">{{ t('工作区') }}</text>
          <text class="value small">{{ status?.workspace || '—' }}</text>
        </view>
        <view class="row">
          <text class="label">{{ t('完全自主档') }}</text>
          <text class="value small">{{ autonomyText }}</text>
        </view>
        <text v-if="blockersText" class="super-hint warn">{{ blockersText }}</text>
        <text v-if="status?.lastError" class="super-error">{{ status.lastError }}</text>
        <text v-if="store.superError" class="super-error">{{ store.superError }}</text>
      </view>

      <view class="card">
        <text class="card-title">{{ t('应急操作') }}</text>
        <view class="card-actions">
          <button class="btn primary small-btn" :disabled="!online || busy" @click="rescueAction">{{ rescueLabel }}</button>
          <button v-if="running" class="btn ghost small-btn" :disabled="!online || busy" @click="cancelAction">{{ t('取消本轮') }}</button>
          <button class="btn ghost small-btn" :disabled="!online || busy" @click="resetAction">{{ t('新会话') }}</button>
        </view>
        <text class="super-hint">{{ t('「一键抢救」会放开卡住的审批、取消所有正在跑的任务并清空排队，不动会话和文件；「新会话」只在上一轮彻底卡住时用。') }}</text>
        <view v-if="rescueActions.length" class="super-rescue">
          <text class="super-rescue-title">{{ t('上次抢救结果') }}</text>
          <view v-for="(action, index) in rescueActions" :key="index" class="super-rescue-row">
            <text class="super-rescue-dot" :class="{ ok: action.ok, fail: !action.ok }">{{ action.ok ? '✓' : '✗' }}</text>
            <text class="super-rescue-text">{{ action.label }}{{ action.detail ? '：' + action.detail : '' }}</text>
          </view>
        </view>
      </view>

      <view class="card">
        <text class="card-title">{{ t('对话') }}</text>
        <text v-if="!messages.length" class="super-hint">{{ t('还没有消息。在下面输入指令，让超级 Pilot 去检查和修复。') }}</text>
        <view v-for="message in messages" :key="message.id" class="super-msg" :class="'role-' + message.role">
          <text class="super-msg-role">{{ roleLabel(message) }}</text>
          <text class="super-msg-body" :class="{ error: message.isError }">{{ message.content }}</text>
        </view>
        <textarea
          class="super-input"
          v-model="prompt"
          :maxlength="4000"
          auto-height
          :placeholder="t('告诉超级 Pilot 要检查或修复什么，例如：主引擎起不来了，帮我看看日志')"
        />
        <view class="card-actions">
          <button class="btn primary small-btn" :disabled="!online || busy || !prompt.trim()" @click="sendAction">{{ sendLabel }}</button>
        </view>
      </view>
    </template>
  </view>
</template>

<script>
import { t } from '../../lib/i18n.js'
import {
  cancelSuperPilot,
  init,
  loadSuperPilot,
  onAppShow,
  rescueSuperPilot,
  resetSuperPilot,
  sendSuperPilot,
  store
} from '../../store/index.js'

function stateLabel(state) {
  switch (state) {
    case 'booting':
      return t('启动中')
    case 'ready':
      return t('就绪')
    case 'running':
      return t('执行中')
    case 'failed':
      return t('启动失败')
    default:
      return state ? String(state) : t('未知')
  }
}

function blockerLabel(blocker) {
  switch (blocker) {
    case 'disabled':
      return t('完全自主档未开启')
    case 'manual-mode':
      return t('审批模式不是「全部自动」')
    case 'token-budget':
      return t('token 预算偏低')
    case 'step-cap':
      return t('最大步数偏低')
    case 'engine-unavailable':
      return t('独立引擎未能启动')
    default:
      return String(blocker || '')
  }
}

function roleText(role) {
  switch (role) {
    case 'user':
      return t('我')
    case 'assistant':
      return t('超级 Pilot')
    case 'tool':
      return t('工具')
    case 'system':
      return t('系统')
    default:
      return String(role || '')
  }
}

export default {
  data() {
    return {
      prompt: '',
      rescueActions: [],
      shown: false
    }
  },
  computed: {
    store() {
      return store
    },
    online() {
      return store.connectionState === 'connected' && store.agentOnline === true
    },
    status() {
      return store.superStatus
    },
    messages() {
      return Array.isArray(store.superMessages) ? store.superMessages : []
    },
    running() {
      return this.status?.state === 'running'
    },
    busy() {
      return store.superLoading === true || Boolean(store.superBusy)
    },
    stateText() {
      if (!this.status) return t('未读取')
      return stateLabel(this.status.state)
    },
    autonomyText() {
      return this.status?.autonomy?.active ? t('已开启') : t('未开启')
    },
    blockersText() {
      const blockers = this.status?.autonomy?.blockers
      if (!Array.isArray(blockers) || !blockers.length) return ''
      return `${t('未满足的条件：')}${blockers.map(blockerLabel).join('、')}`
    },
    rescueLabel() {
      return store.superBusy === 'rescue' ? t('抢救中…') : t('一键抢救')
    },
    sendLabel() {
      return store.superBusy === 'send' ? t('发送中…') : t('发送')
    }
  },
  onLoad() {
    try {
      init()
    } catch (error) {
      console.error('[pilot] 超级 Pilot 页初始化失败', error)
    }
    void this.reload()
  },
  onShow() {
    init()
    onAppShow()
    // 首次进入时 onLoad 已经在读，不重复发。
    if (this.shown) void this.reload()
    this.shown = true
  },
  methods: {
    t,
    back() {
      const pages = getCurrentPages()
      if (Array.isArray(pages) && pages.length > 1) {
        uni.navigateBack()
      } else {
        uni.reLaunch({ url: '/pages/settings/index' })
      }
    },
    reload() {
      return loadSuperPilot()
    },
    roleLabel(message) {
      return roleText(message?.role)
    },
    async rescueAction() {
      if (!this.online || this.busy) return
      try {
        const result = await rescueSuperPilot()
        if (result && Array.isArray(result.actions)) this.rescueActions = result.actions
        uni.showToast({ title: t('已执行一键抢救'), icon: 'none' })
      } catch (error) {
        uni.showToast({ title: this.errorText(error), icon: 'none' })
      }
    },
    async cancelAction() {
      if (!this.online || this.busy) return
      try {
        await cancelSuperPilot()
        uni.showToast({ title: t('已取消本轮'), icon: 'none' })
      } catch (error) {
        uni.showToast({ title: this.errorText(error), icon: 'none' })
      }
    },
    async resetAction() {
      if (!this.online || this.busy) return
      try {
        await resetSuperPilot()
        this.prompt = ''
        uni.showToast({ title: t('已开启新会话'), icon: 'none' })
      } catch (error) {
        uni.showToast({ title: this.errorText(error), icon: 'none' })
      }
    },
    async sendAction() {
      const text = this.prompt.trim()
      if (!this.online || this.busy || !text) return
      try {
        await sendSuperPilot(text)
        this.prompt = ''
      } catch (error) {
        uni.showToast({ title: this.errorText(error), icon: 'none' })
      }
    },
    errorText(error) {
      return error instanceof Error ? error.message : String(error || t('操作失败'))
    }
  }
}
</script>

<style>
.super-page .super-refresh {
  margin-left: auto;
  padding: 8rpx 4rpx;
  color: var(--accent-soft);
  font-size: calc(25rpx * var(--font-scale));
}
.super-hint {
  display: block;
  margin-top: 8rpx;
  color: var(--muted);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.6;
}
.super-hint.warn {
  color: var(--warn, #e3a008);
}
.super-error {
  display: block;
  margin-top: 10rpx;
  color: var(--danger);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.6;
  word-break: break-all;
}
.super-running {
  color: var(--accent-soft);
}
.super-rescue {
  margin-top: 14rpx;
}
.super-rescue-title {
  display: block;
  color: var(--muted);
  font-size: calc(23rpx * var(--font-scale));
  margin-bottom: 6rpx;
}
.super-rescue-row {
  display: flex;
  align-items: flex-start;
  gap: 10rpx;
  padding: 4rpx 0;
}
.super-rescue-dot.ok {
  color: var(--success, #22c55e);
}
.super-rescue-dot.fail {
  color: var(--danger);
}
.super-rescue-text {
  flex: 1;
  color: var(--text);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.6;
  word-break: break-all;
}
.super-msg {
  margin-top: 14rpx;
  padding: 14rpx 16rpx;
  border-radius: 16rpx;
  background: var(--bg-soft);
}
.super-msg.role-user {
  background: var(--accent-wash);
}
.super-msg-role {
  display: block;
  color: var(--muted);
  font-size: calc(22rpx * var(--font-scale));
  margin-bottom: 6rpx;
}
.super-msg-body {
  color: var(--text);
  font-size: calc(25rpx * var(--font-scale));
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}
.super-msg-body.error {
  color: var(--danger);
}
.super-input {
  width: 100%;
  box-sizing: border-box;
  min-height: 120rpx;
  margin-top: 14rpx;
  padding: 18rpx 20rpx;
  border-radius: 16rpx;
  background: var(--input-bg, rgba(255, 255, 255, 0.04));
  color: var(--text);
  font-size: calc(26rpx * var(--font-scale));
}
</style>
