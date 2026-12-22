<template>
  <!-- 远程 Pilot 管理（手机版）：把电脑端「远程 Pilot 管理」面板搬到手机上。
       手机只负责画视图与发 remote.* 动作，主机列表、连接状态、反控开关都在电脑端落盘。 -->
  <view class="page remote-page content-page" :class="[{ 'theme-light': store.theme === 'light' }, 'accent-' + store.accent, 'btn-scheme-' + store.buttonScheme, 'font-' + store.fontSize, 'contrast-' + store.contrast, 'saturation-' + store.saturation]">
    <view class="topbar">
      <view class="back" @click="back"><view class="back-arrow"></view></view>
      <text class="title">{{ t('远程 Pilot 管理') }}</text>
      <text class="remote-refresh" @click="reload">{{ store.remoteLoading ? t('读取中…') : t('刷新') }}</text>
    </view>

    <view v-if="store.remoteSupported === false" class="card">
      <text class="remote-hint">{{ t('这台电脑的 Pilot 版本较旧，不支持远程 Pilot 管理。请先在电脑上升级 Pilot。') }}</text>
    </view>

    <template v-else>
      <!-- 接入一台远程电脑：粘贴对方的接入码，或用它的唯一码 + 密码。 -->
      <view class="card">
        <text class="card-title">{{ t('接入一台远程电脑') }}</text>
        <text class="remote-hint">{{ t('粘贴另一台电脑「手机连接」里的接入码，或输入它显示的唯一码和密码。') }}</text>
        <view class="remote-modes">
          <text class="remote-mode" :class="{ active: mode === 'link' }" @click="setMode('link')">{{ t('粘贴接入码') }}</text>
          <text class="remote-mode" :class="{ active: mode === 'code' }" @click="setMode('code')">{{ t('唯一码') }}</text>
        </view>
        <template v-if="mode === 'link'">
          <textarea
            v-model="linkText"
            class="remote-input remote-area"
            :maxlength="4000"
            auto-height
            :placeholder="t('粘贴 pilot://pair#p=… 接入码')"
          />
        </template>
        <template v-else>
          <input v-model="code" class="remote-input" :maxlength="64" :placeholder="t('唯一码')" />
          <input v-model="password" class="remote-input" password :maxlength="64" :placeholder="t('密码')" />
        </template>
        <input v-model="alias" class="remote-input" :maxlength="40" :placeholder="t('显示名称（可留空）')" />
        <button class="btn primary block remote-submit" :disabled="!!store.remotePairBusy" @click="pair">
          {{ store.remotePairBusy ? t('接入中…') : t('接入') }}
        </button>
        <text v-if="pairError" class="remote-error">{{ pairError }}</text>
      </view>

      <!-- 已接入的远程电脑：连接/断开、反控开关、SSH 终端、改名、移除。 -->
      <view class="card">
        <view class="remote-card-head">
          <text class="card-title remote-card-title">{{ t('已接入的远程电脑') }}</text>
          <text class="remote-count">{{ hosts.length }}</text>
        </view>
        <text v-if="store.remoteError && !hosts.length" class="remote-error">{{ store.remoteError }}</text>
        <template v-else-if="!hosts.length">
          <text class="remote-hint">{{ store.remoteLoading ? t('读取中…') : t('还没有接入远程电脑。') }}</text>
        </template>
        <view v-for="host in hosts" :key="host.id" class="remote-host">
          <view class="remote-host-head">
            <template v-if="renamingId === host.id">
              <input v-model="renameValue" class="remote-input remote-rename" :maxlength="40" :placeholder="t('显示名称（可留空）')" />
              <button class="btn ghost small-btn" :disabled="busyId === host.id" @click="saveRename(host)">{{ t('保存') }}</button>
              <button class="btn ghost small-btn" :disabled="busyId === host.id" @click="cancelRename">{{ t('取消') }}</button>
            </template>
            <template v-else>
              <text class="remote-host-name">{{ host.deviceName }}</text>
              <text class="remote-state" :class="'is-' + host.state">{{ stateText(host.state) }}</text>
            </template>
          </view>
          <text class="remote-meta">{{ metaText(host) }}</text>
          <text v-if="host.error" class="remote-error">{{ host.error }}</text>
          <view v-if="isOnline(host) && host.runningSessions.length" class="remote-running">
            <text class="remote-running-head">{{ t('线上正在跑') }}</text>
            <view v-for="run in host.runningSessions" :key="run.id" class="remote-running-row">
              <text class="remote-running-name">{{ runningTitle(run) }}</text>
              <button class="btn ghost small-btn" :disabled="busyId === host.id" @click="stopSession(host, run)">{{ t('停止') }}</button>
            </view>
          </view>
          <view class="remote-actions">
            <button v-if="isOnline(host)" class="btn ghost small-btn" :disabled="busyId === host.id" @click="disconnect(host)">{{ t('断开') }}</button>
            <button v-else class="btn primary small-btn" :disabled="busyId === host.id || host.state === 'connecting'" @click="connect(host)">{{ t('连接') }}</button>
            <button class="btn ghost small-btn" :disabled="busyId === host.id || !isOnline(host)" @click="toggleReverse(host)">{{ host.reverse ? t('关闭反控') : t('开启反控') }}</button>
            <button class="btn ghost small-btn" :disabled="busyId === host.id || !isOnline(host)" @click="openSsh(host)">{{ t('打开 SSH 终端') }}</button>
            <button class="btn ghost small-btn" :disabled="busyId === host.id" @click="startRename(host)">{{ t('改名') }}</button>
            <button class="btn danger small-btn" :disabled="busyId === host.id" @click="removeHost(host)">{{ t('移除') }}</button>
          </view>
          <view v-if="sshNotice && sshNotice.hostId === host.id" class="remote-ssh-notice">
            <text class="remote-error">{{ sshNotice.text }}</text>
            <button v-if="sshNotice.fix" class="btn ghost small-btn" :disabled="busyId === host.id" @click="openSshSettings(host)">{{ t('让对方打开设置页') }}</button>
          </view>
        </view>
      </view>

      <!-- 被控端视角：允许反控本机的 Pilot。 -->
      <view class="card">
        <text class="card-title">{{ t('已允许反控本机的 Pilot') }}</text>
        <text class="remote-hint">{{ t('这些控制端可以在你这里打开反控，从而反向控制本机或使用 SSH。') }}</text>
        <text v-if="!peers.length" class="remote-hint">{{ t('还没有控制端获得反控授权。') }}</text>
        <view v-for="peer in peers" :key="peer.phoneId" class="remote-peer">
          <text class="remote-peer-name">{{ peer.name }}</text>
          <text class="remote-state" :class="peer.online ? 'is-online' : 'is-idle'">{{ peer.online ? t('在线') : t('离线') }}</text>
        </view>
      </view>
    </template>
  </view>
</template>

<script>
import { t } from '../../lib/i18n.js'
import { hostOnline } from '../../lib/remote-pilots.js'
import {
  connectRemotePilot,
  disconnectRemotePilot,
  fetchRemotePilotSshFix,
  init,
  loadRemotePilots,
  onAppShow,
  openRemotePilotSshSettings,
  openRemotePilotSshTerminal,
  pairRemotePilot,
  pairRemotePilotByCode,
  removeRemotePilot,
  renameRemotePilot,
  setRemotePilotReverse,
  stopRemotePilotSession,
  store
} from '../../store/index.js'

export default {
  data() {
    return {
      // 'link' = 粘贴接入码；'code' = 唯一码 + 密码。
      mode: 'link',
      linkText: '',
      code: '',
      password: '',
      alias: '',
      pairError: '',
      renamingId: '',
      renameValue: '',
      // 最近一次「打开 SSH 终端」的结果提示（只挂在对应主机卡片下）。
      sshNotice: null,
      shown: false
    }
  },
  computed: {
    store() {
      return store
    },
    hosts() {
      return Array.isArray(store.remoteHosts) ? store.remoteHosts : []
    },
    peers() {
      return Array.isArray(store.remotePeers) ? store.remotePeers : []
    },
    busyId() {
      return store.remoteBusyId
    }
  },
  onLoad() {
    try {
      init()
    } catch (error) {
      console.error('[pilot] 远程 Pilot 管理页初始化失败', error)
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
    isOnline(host) {
      return hostOnline(host)
    },
    back() {
      const pages = getCurrentPages()
      if (Array.isArray(pages) && pages.length > 1) {
        uni.navigateBack()
      } else {
        uni.reLaunch({ url: '/pages/settings/index' })
      }
    },
    reload() {
      if (store.remoteLoading) return Promise.resolve()
      return loadRemotePilots().catch(() => {})
    },
    setMode(mode) {
      this.mode = mode === 'code' ? 'code' : 'link'
      this.pairError = ''
    },
    errorText(error) {
      const message = String(error?.message || '').slice(0, 300)
      if (/不支持该操作|远程节点不支持|不支持在手机上管理远程/.test(message)) {
        return t('这台电脑的 Pilot 版本较旧，不支持远程 Pilot 管理。请先在电脑上升级 Pilot。')
      }
      return message || t('操作失败')
    },
    toast(message) {
      const text = String(message || '').slice(0, 120)
      if (!text) return
      try {
        uni.showToast({ title: text, icon: 'none' })
      } catch {
        // ignore
      }
    },
    async pair() {
      if (store.remotePairBusy) return
      this.pairError = ''
      if (this.mode === 'code') {
        if (!this.code.trim()) {
          this.pairError = t('请填写唯一码')
          return
        }
        if (!this.password.trim()) {
          this.pairError = t('请填写密码')
          return
        }
      } else if (!this.linkText.trim()) {
        this.pairError = t('请先粘贴接入码')
        return
      }
      try {
        if (this.mode === 'code') {
          await pairRemotePilotByCode({
            code: this.code,
            password: this.password,
            name: this.alias
          })
        } else {
          await pairRemotePilot({ linkText: this.linkText, name: this.alias })
        }
        this.linkText = ''
        this.code = ''
        this.password = ''
        this.alias = ''
        this.toast(t('已接入远程电脑'))
      } catch (error) {
        this.pairError = this.errorText(error)
      }
    },
    stateText(state) {
      if (state === 'online') return t('在线')
      if (state === 'connecting') return t('连接中…')
      if (state === 'error') return t('连接出错')
      return t('未连接')
    },
    metaText(host) {
      const kind = host.kind === 'cli' ? t('命令行节点') : t('桌面端')
      return host.relayHost ? `${kind} · ${host.relayHost}` : kind
    },
    runningTitle(run) {
      const title = run.title || t('未命名会话')
      return run.workspaceName ? `${title} · ${run.workspaceName}` : title
    },
    async stopSession(host, run) {
      try {
        await stopRemotePilotSession(host.id, run.id)
        this.toast(t('已停止远程会话'))
      } catch (error) {
        this.toast(this.errorText(error))
      }
    },
    async connect(host) {
      try {
        await connectRemotePilot(host.id)
      } catch (error) {
        this.toast(this.errorText(error))
      }
    },
    async disconnect(host) {
      try {
        await disconnectRemotePilot(host.id)
      } catch (error) {
        this.toast(this.errorText(error))
      }
    },
    async removeHost(host) {
      try {
        await removeRemotePilot(host.id)
        if (this.sshNotice && this.sshNotice.hostId === host.id) this.sshNotice = null
        if (this.renamingId === host.id) this.cancelRename()
      } catch (error) {
        this.toast(this.errorText(error))
      }
    },
    async toggleReverse(host) {
      const enabled = !host.reverse
      try {
        const view = await setRemotePilotReverse(host.id, enabled)
        const name = view?.deviceName || host.deviceName
        this.toast(
          enabled
            ? t('已开启反控：{v1} 可以控制本机', { v1: name })
            : t('已关闭反控：{v1} 不能再控制本机', { v1: name })
        )
      } catch (error) {
        this.toast(this.errorText(error))
      }
    },
    async openSsh(host) {
      this.sshNotice = null
      try {
        const result = await openRemotePilotSshTerminal(host.id)
        const target = result?.port ? `${result.target}:${result.port}` : String(result?.target || '')
        const text =
          result?.transport === 'relay-terminal'
            ? t('直连 SSH 不通，已通过中继打开远程终端：{v1}', { v1: target })
            : t('已在新终端里打开 SSH：{v1}', { v1: target })
        this.sshNotice = { hostId: host.id, text, fix: null }
        this.toast(text)
      } catch (error) {
        const fix = await fetchRemotePilotSshFix(host.id)
        this.sshNotice = { hostId: host.id, text: this.errorText(error), fix }
      }
    },
    async openSshSettings(host) {
      const fix = this.sshNotice?.fix || null
      try {
        const result = await openRemotePilotSshSettings(host.id)
        if (result?.opened) {
          this.sshNotice = {
            hostId: host.id,
            text: t('已让对方电脑打开系统设置页，打开 SSH 服务后重试。'),
            fix: null
          }
        } else {
          const detail = String(result?.reason || result?.hint || '')
          this.sshNotice = {
            hostId: host.id,
            text: t('对方无法自动打开设置页：{v1}', { v1: detail }),
            fix
          }
        }
      } catch (error) {
        this.sshNotice = { hostId: host.id, text: this.errorText(error), fix }
      }
    },
    startRename(host) {
      this.renamingId = host.id
      this.renameValue = host.deviceName || ''
    },
    cancelRename() {
      this.renamingId = ''
      this.renameValue = ''
    },
    async saveRename(host) {
      try {
        await renameRemotePilot(host.id, this.renameValue)
        this.cancelRename()
      } catch (error) {
        this.toast(this.errorText(error))
      }
    }
  }
}
</script>

<style>
.remote-page .remote-refresh {
  margin-left: auto;
  padding: 8rpx 4rpx;
  color: var(--accent-soft);
  font-size: calc(25rpx * var(--font-scale));
}
.remote-hint {
  display: block;
  margin-top: 8rpx;
  color: var(--muted);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.6;
}
.remote-error {
  display: block;
  margin-top: 10rpx;
  color: var(--danger);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.6;
  word-break: break-all;
}
.remote-modes {
  display: flex;
  gap: 12rpx;
  margin: 18rpx 0 14rpx;
}
.remote-mode {
  padding: 10rpx 26rpx;
  border-radius: 999rpx;
  background: var(--bg-soft);
  color: var(--muted);
  font-size: calc(25rpx * var(--font-scale));
}
.remote-mode.active {
  background: var(--accent-wash);
  color: var(--accent-soft);
  font-weight: 600;
}
.remote-input {
  width: 100%;
  box-sizing: border-box;
  margin-top: 14rpx;
  padding: 18rpx 20rpx;
  border-radius: 16rpx;
  background: var(--input-bg, rgba(255, 255, 255, 0.04));
  color: var(--text);
  font-size: calc(26rpx * var(--font-scale));
}
.remote-area {
  min-height: 120rpx;
  line-height: 1.6;
}
.remote-submit {
  margin-top: 20rpx;
}
.remote-card-head {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-bottom: 8rpx;
}
.remote-card-title {
  margin-bottom: 0;
}
.remote-count {
  min-width: 36rpx;
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background: var(--bg-soft);
  color: var(--muted);
  font-size: calc(22rpx * var(--font-scale));
  text-align: center;
}
.remote-host {
  margin-top: 18rpx;
  padding: 20rpx;
  border-radius: var(--card-radius-sm);
  background: var(--bg-soft);
}
.remote-host-head {
  display: flex;
  align-items: center;
  gap: 12rpx;
}
.remote-host-name {
  flex: 1;
  min-width: 0;
  color: var(--text-strong);
  font-size: calc(28rpx * var(--font-scale));
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.remote-state {
  flex-shrink: 0;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background: var(--bg);
  color: var(--muted);
  font-size: calc(22rpx * var(--font-scale));
}
.remote-state.is-online {
  color: var(--ok);
}
.remote-state.is-error {
  color: var(--danger);
}
.remote-meta {
  display: block;
  margin-top: 8rpx;
  color: var(--muted);
  font-size: calc(23rpx * var(--font-scale));
  word-break: break-all;
}
.remote-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 16rpx;
}
.remote-rename {
  flex: 1;
  min-width: 0;
  margin-top: 0;
}
.remote-ssh-notice {
  margin-top: 14rpx;
  padding: 16rpx 18rpx;
  border-radius: 16rpx;
  background: var(--accent-wash-soft);
}
.remote-peer {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-top: 14rpx;
  padding: 18rpx 20rpx;
  border-radius: var(--card-radius-sm);
  background: var(--bg-soft);
}
.remote-peer-name {
  flex: 1;
  min-width: 0;
  color: var(--text);
  font-size: calc(26rpx * var(--font-scale));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.remote-running {
  margin-top: 12rpx;
  padding: 14rpx 16rpx;
  border-radius: var(--card-radius-sm);
  background: var(--bg-soft);
}
.remote-running-head {
  color: var(--text-muted, var(--text));
  font-size: calc(22rpx * var(--font-scale));
}
.remote-running-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-top: 10rpx;
}
.remote-running-name {
  flex: 1;
  min-width: 0;
  color: var(--text);
  font-size: calc(26rpx * var(--font-scale));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
