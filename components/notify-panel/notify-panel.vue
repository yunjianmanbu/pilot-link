<template>
  <view class="notify-panel">
    <!-- 电脑端未连接或版本过旧：整块收进一个居中的空态，不散成一行灰字。 -->
    <view v-if="!desktopOnline" class="card notify-empty">
      <text class="notify-empty-title">{{ t('未连接电脑') }}</text>
      <text class="notify-empty-hint">
        {{ t('通知由电脑端发出：连接电脑后才能设置收信邮箱和要通知的事件。') }}
      </text>
    </view>

    <view v-else-if="!settings" class="card notify-empty">
      <text class="notify-empty-title">{{ loading ? t('正在读取通知设置…') : t('还没有读到通知设置') }}</text>
      <text class="notify-empty-hint">
        {{ loading ? t('稍等一下，正在向电脑取当前的设置。') : t('电脑端可能还在准备，点下面按钮再读一次。') }}
      </text>
      <view v-if="!loading" class="notify-actions">
        <button class="btn ghost small-btn" @click="reload">{{ t('重新读取') }}</button>
      </view>
    </view>

    <template v-else>
      <!--
        合并成一项「通知」后仍分两张卡，因为它们回答的是两个问题：
        「用哪个邮箱发」要一次填对并且能测通；「哪些事发信」是随时会改的勾选。
        顺序按依赖排：先有能发信的邮箱，才谈得上开哪些通知。
      -->
      <view class="card">
        <view class="notify-card-head">
          <view class="notify-card-heading">
            <text class="card-title">{{ t('发信邮箱') }}</text>
            <text class="notify-card-hint">
              {{ t('收件人、SMTP 登录名和发件人都是这一个地址，也就是自己发给自己。') }}
            </text>
          </view>
        </view>

        <view class="notify-field">
          <text class="notify-label">{{ t('邮箱地址') }}</text>
          <input
            v-model="mail.emailTo"
            class="notify-input"
            :placeholder="t('多个地址用逗号分隔')"
            :maxlength="320"
            @blur="guessMailPreset"
          />
          <text class="notify-hint">
            {{ t('邮件发到这个地址，也用它登录 SMTP 和充当发件人；多个地址时只有第一个参与发信。') }}
          </text>
        </view>

        <view class="notify-field">
          <text class="notify-label">{{ t('邮箱服务商') }}</text>
          <view class="notify-select" @click="presetPickerVisible = true">
            <text class="notify-select-text">{{ mailPresetLabel }}</text>
            <text class="notify-select-chevron">›</text>
          </view>
          <text class="notify-hint">
            {{ t('选常用邮箱会自动填好服务器、端口和加密方式，地址仍然自己填写；用自己的服务器就选「自定义」。') }}
          </text>
        </view>

        <view class="notify-field">
          <text class="notify-label">{{ t('SMTP 服务器') }}</text>
          <input v-model="mail.smtpHost" class="notify-input" placeholder="smtp.163.com" :maxlength="253" />
        </view>

        <view class="notify-field">
          <text class="notify-label">{{ t('端口') }}</text>
          <input v-model="mail.smtpPort" class="notify-input" type="number" placeholder="465" :maxlength="5" />
        </view>

        <view class="notify-field">
          <text class="notify-label">{{ t('加密方式') }}</text>
          <view class="notify-segment">
            <view
              v-for="option in securityOptions"
              :key="option.value"
              class="notify-segment-item"
              :class="{ active: mail.smtpSecurity === option.value }"
              @click="mail.smtpSecurity = option.value"
            >
              <text class="notify-segment-text">{{ option.label }}</text>
            </view>
          </view>
        </view>

        <view class="notify-field">
          <text class="notify-label">{{ t('授权码') }}</text>
          <view class="notify-secret">
            <input
              v-model="mail.smtpPassword"
              class="notify-input"
              :password="!secretVisible"
              :placeholder="settings.hasPassword ? t('已保存，留空表示不修改') : t('邮箱设置里生成的授权码')"
              :maxlength="400"
            />
            <text class="notify-secret-toggle" @click="secretVisible = !secretVisible">
              {{ secretVisible ? t('隐藏') : t('显示') }}
            </text>
          </view>
          <text class="notify-hint">
            {{ t('授权码不是登录密码。163、QQ 等邮箱要在网页端单独开启 SMTP 并生成授权码。') }}
          </text>
        </view>

        <view class="notify-actions">
          <button class="btn ghost small-btn" :disabled="busy" @click="saveMail">
            {{ saving ? t('保存中…') : t('保存邮箱配置') }}
          </button>
          <button class="btn ghost small-btn" :disabled="busy" @click="sendTestMail">
            {{ t('发送测试邮件') }}
          </button>
        </view>
        <text v-if="mailHint.text" class="notify-hint" :class="mailHint.kind">{{ mailHint.text }}</text>
      </view>

      <view class="card">
        <view class="notify-card-head" @click="toggleNotifyEnabled">
          <view class="notify-card-heading">
            <text class="card-title">{{ t('通知哪些事') }}</text>
            <text class="notify-card-hint">
              {{ t('开启就通知，关闭就不通知；列表按推荐优先级排序。') }}
            </text>
          </view>
          <view class="notify-toggle" :class="{ on: settings.notifyEmailEnabled }">
            <view class="notify-toggle-knob"></view>
          </view>
        </view>

        <template v-if="notifyCatalog.length">
          <view
            v-for="(entry, index) in notifyCatalog"
            :key="entry.id"
            class="notify-choice"
            :class="{ active: isNotifyOn(entry.id), disabled: !settings.notifyEmailEnabled }"
            @click="toggleNotifyEvent(entry.id)"
          >
            <view class="notify-choice-main">
              <text class="notify-choice-label">{{ index + 1 }}. {{ notifyLabel(entry) }}</text>
              <text class="notify-choice-desc">{{ notifyHint(entry) }}</text>
            </view>
            <view class="notify-check" :class="{ on: isNotifyOn(entry.id) }">
              <text v-if="isNotifyOn(entry.id)" class="notify-check-mark">✓</text>
            </view>
          </view>
          <text class="notify-hint">
            {{ t('已选 {v1} / {v2} 项', { v1: activeNotifyEvents.length, v2: String(settings.notifyEmailEvents.length) }) }}
          </text>
        </template>
        <text v-else class="notify-hint">
          {{ t('这台电脑的 Pilot 版本较旧，请在电脑端的「邮箱配置 → 通知配置」里设置。') }}
        </text>
      </view>
    </template>

    <app-picker
      :visible="presetPickerVisible"
      :title="t('邮箱服务商')"
      :subtitle="t('选好后可以继续改服务器和端口；地址照常自己填。')"
      :options="mailPresetOptions"
      :value="mailPresetIndex"
      @select="onMailPresetPick"
      @close="presetPickerVisible = false"
    />
  </view>
</template>

<script>
import AppPicker from '../app-picker/app-picker.vue'
import { getLocale, t } from '../../lib/i18n.js'
import {
  EMPTY_MAIL,
  MAIL_PRESETS,
  matchPresetByEmail,
  matchPresetByHost
} from '../../lib/mail-presets.js'
import { notifyEventHint, notifyEventLabel } from '../../lib/notify-catalog.js'
import { loadReflect, saveReflectSettings, sendReflectTestMail, store } from '../../store/index.js'

/**
 * 邮件通知面板。
 *
 * 这两块（发信邮箱 / 通知哪些事）原来长在进化页的反思面板里，用户要到「进化 → 反思」
 * 才找得到，和「设置」里其它客户端偏好分成两处。现在它们作为设置的一个分区
 * 「通知」出现，反思面板只留反思本身该管的东西（模型、间隔、问题域、报告）。
 *
 * 读写仍然走反思设置的同一个接口（saveReflectSettings）：电脑端把邮件与通知
 * 存在同一份 refine settings 里，手机端没必要为了搬家另开一条通道。
 */
export default {
  name: 'NotifyPanel',
  components: { AppPicker },
  props: {
    desktopOnline: { type: Boolean, default: false }
  },
  data() {
    return {
      mail: { ...EMPTY_MAIL },
      secretVisible: false,
      mailHint: { text: '', kind: '' },
      presetPickerVisible: false
    }
  },
  computed: {
    settings() {
      return store.reflect?.settings || null
    },
    loading() {
      return store.reflectLoading
    },
    busy() {
      return !!store.reflectAction
    },
    saving() {
      return store.reflectAction === 'saving'
    },
    notifyCatalog() {
      const list = this.settings?.notifyCatalog
      return Array.isArray(list) ? list : []
    },
    activeNotifyEvents() {
      const list = this.settings?.notifyEmailEvents
      return Array.isArray(list) ? list : []
    },
    securityOptions() {
      return [
        { value: 'tls', label: t('SSL/TLS') },
        { value: 'starttls', label: 'STARTTLS' },
        { value: 'none', label: t('不加密') }
      ]
    },
    /** 「自定义」永远排在最后一项：用户自己填服务器时下拉停在这里。 */
    mailPresetOptions() {
      return [
        ...MAIL_PRESETS.map((preset) => ({
          label: preset.label(),
          hint: `${preset.host}:${preset.port}`
        })),
        { label: t('自定义'), hint: t('自己填服务器地址') }
      ]
    },
    mailPresetIndex() {
      const host = String(this.mail.smtpHost || '').trim().toLowerCase()
      const index = MAIL_PRESETS.findIndex((preset) => preset.host === host)
      return index < 0 ? MAIL_PRESETS.length : index
    },
    mailPresetLabel() {
      return this.mailPresetOptions[this.mailPresetIndex].label
    }
  },
  mounted() {
    this.syncMailDraft()
    if (this.desktopOnline) void loadReflect().then(() => this.syncMailDraft())
  },
  methods: {
    applyMailPreset(preset) {
      this.mail = {
        ...this.mail,
        smtpHost: preset.host,
        smtpPort: String(preset.port),
        smtpSecurity: preset.security
      }
    },
    onMailPresetPick(index) {
      this.presetPickerVisible = false
      const preset = MAIL_PRESETS[Number(index)]
      if (preset) {
        this.applyMailPreset(preset)
        return
      }
      // 「自定义」：清空服务器地址，否则下拉会立刻又跳回刚选的预设，看起来像没生效。
      this.mail = { ...this.mail, smtpHost: '', smtpPort: '465', smtpSecurity: 'tls' }
    },
    /**
     * 填完地址顺手把服务器带出来。只在服务器还空着、或当前值本来就等于另一个预设时
     * 才跟随：用户手写的自有服务器不能被一次失焦覆盖。
     */
    guessMailPreset() {
      const preset = matchPresetByEmail(this.mail.emailTo)
      if (!preset) return
      if (this.mail.smtpHost.trim() && !matchPresetByHost(this.mail.smtpHost)) return
      this.applyMailPreset(preset)
    },
    reload() {
      if (!this.desktopOnline || this.loading) return
      void loadReflect().then(() => this.syncMailDraft())
    },
    /**
     * 把电脑端的邮件配置灌进本地草稿。授权码只写不读——输入框永远是空值，
     * 留空即「不修改」，真的输入了才提交，避免把已保存的凭据静默清掉。
     */
    syncMailDraft() {
      const settings = this.settings
      if (!settings) return
      this.mail = {
        emailTo: settings.emailTo || '',
        smtpHost: settings.smtpHost || '',
        smtpPort: String(settings.smtpPort || 465),
        smtpSecurity: settings.smtpSecurity || 'tls',
        smtpPassword: ''
      }
      this.mailHint = { text: '', kind: '' }
    },
    toast(title) {
      try {
        uni.showToast({ title, icon: 'none' })
      } catch {
        // 测试环境没有 uni：不需要提示。
      }
    },
    /** 保存一个补丁并同步回草稿；失败时回到电脑端的真实值，别停在没生效的状态。 */
    async patch(patch) {
      try {
        await saveReflectSettings(patch)
        this.syncMailDraft()
        return true
      } catch (error) {
        this.toast(error?.message || t('保存失败'))
        await loadReflect()
        this.syncMailDraft()
        return false
      }
    },
    /** 总开关：关掉则一条通知都不发（邮箱配置保留不变）。 */
    toggleNotifyEnabled() {
      if (this.busy || !this.settings) return
      void this.patch({ notifyEmailEnabled: !this.settings.notifyEmailEnabled })
    },
    isNotifyOn(id) {
      return this.activeNotifyEvents.includes(id)
    },
    toggleNotifyEvent(id) {
      if (this.busy || !this.settings || !this.settings.notifyEmailEnabled) return
      const current = this.activeNotifyEvents
      const next = current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]
      void this.patch({ notifyEmailEvents: next })
    },
    /**
     * 目录里带的是 `zh`/`en` 两套文案（见 lib/notify-catalog.js），不是 `label`：
     * 直接读 `entry.label` 会一路回落到英文事件 id，中文模式下整列都是英文。
     */
    notifyLabel(entry) {
      return notifyEventLabel(entry, getLocale())
    },
    notifyHint(entry) {
      return notifyEventHint(entry, getLocale())
    },
    async saveMail() {
      if (this.busy || !this.settings) return
      const port = Number(this.mail.smtpPort) || 0
      if (port < 1 || port > 65535) {
        this.mailHint = { text: t('端口需要是 1-65535 之间的数字。'), kind: 'error' }
        return
      }
      const emailTo = String(this.mail.emailTo || '').trim()
      if (this.settings.notifyEmailEnabled && !emailTo.includes('@')) {
        this.mailHint = { text: t('开启邮件通知时，邮箱地址必须包含 @。'), kind: 'error' }
        return
      }
      const patch = {
        // 空输入框 = 用户要清掉这一项：发 null。空串在主进程里是「保持原值」，
        // 传过去会让这次清空静默失效。
        emailTo: emailTo || null,
        smtpHost: String(this.mail.smtpHost || '').trim() || null,
        smtpPort: port,
        smtpSecurity: this.mail.smtpSecurity
      }
      // 授权码留空 = 不修改；只有真的输入了才提交。
      const password = String(this.mail.smtpPassword || '').trim()
      if (password) patch.smtpPassword = password
      const ok = await this.patch(patch)
      this.mailHint = {
        text: ok ? t('邮箱配置已保存。') : t('保存失败，请检查后再试。'),
        kind: ok ? '' : 'error'
      }
    },
    async sendTestMail() {
      if (this.busy) return
      this.mailHint = { text: t('正在发送测试邮件…'), kind: '' }
      try {
        const result = await sendReflectTestMail(String(this.mail.emailTo || '').trim())
        this.mailHint = result.ok
          ? { text: t('测试邮件已发出，请查看收件箱（也可能在垃圾箱）。'), kind: '' }
          : { text: result.error || t('测试邮件没有发出去。'), kind: 'error' }
      } catch (error) {
        this.mailHint = { text: error?.message || t('测试邮件没有发出去。'), kind: 'error' }
      }
    }
  }
}
</script>

<style>
/* 卡片本身走 App.vue 的 .card 基线，这里只补控件；命名统一 notify-*，
   不再借用 reflect-* 的类，避免两个面板的样式互相影响。 */
.notify-panel {
  display: flex;
  flex-direction: column;
}

.notify-empty {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}
.notify-empty-title {
  color: var(--text);
  font-size: calc(27rpx * var(--font-scale));
  font-weight: 650;
}
.notify-empty-hint {
  color: var(--muted);
  font-size: calc(23rpx * var(--font-scale));
  line-height: 1.6;
}

.notify-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18rpx;
}
.notify-card-heading {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}
.notify-card-hint {
  color: var(--muted);
  font-size: calc(23rpx * var(--font-scale));
  line-height: 1.55;
}

.notify-field {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  margin-top: 20rpx;
}
.notify-label {
  color: var(--dim);
  font-size: calc(23rpx * var(--font-scale));
  font-weight: 600;
}
.notify-input {
  width: 100%;
  height: calc(74rpx * var(--font-scale));
  padding: 0 18rpx;
  border-radius: 14rpx;
  background: var(--input-bg);
  color: var(--text);
  font-size: calc(25rpx * var(--font-scale));
  box-sizing: border-box;
}
.notify-hint {
  color: var(--dim);
  font-size: calc(22rpx * var(--font-scale));
  line-height: 1.55;
}
.notify-hint.error {
  color: var(--danger);
}

.notify-select {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  height: calc(72rpx * var(--font-scale));
  padding: 0 20rpx;
  border-radius: 14rpx;
  background: var(--input-bg);
  box-sizing: border-box;
}
.notify-select-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--text);
  font-size: calc(25rpx * var(--font-scale));
}
.notify-select-chevron {
  flex: none;
  color: var(--dim);
  font-size: calc(26rpx * var(--font-scale));
  line-height: 1;
}

.notify-secret {
  display: flex;
  align-items: center;
  gap: 12rpx;
}
.notify-secret-toggle {
  flex: none;
  padding: 10rpx 6rpx;
  color: var(--accent-soft);
  font-size: calc(23rpx * var(--font-scale));
}

.notify-segment {
  display: flex;
  gap: 8rpx;
  padding: 4rpx;
  border-radius: 14rpx;
  background: var(--input-bg);
}
.notify-segment-item {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12rpx 8rpx;
  border-radius: 11rpx;
  transition: background 0.18s ease;
}
.notify-segment-item.active {
  background: var(--accent-wash);
}
.notify-segment-text {
  color: var(--dim);
  font-size: calc(22rpx * var(--font-scale));
  line-height: 1.4;
  text-align: center;
}
.notify-segment-item.active .notify-segment-text {
  color: var(--accent-soft);
  font-weight: 600;
}

.notify-actions {
  display: flex;
  gap: 12rpx;
  margin-top: 22rpx;
}

.notify-toggle {
  flex: none;
  width: 76rpx;
  height: 44rpx;
  border-radius: 999rpx;
  background: var(--input-bg);
  padding: 4rpx;
  box-sizing: border-box;
  transition: background 0.2s ease;
}
.notify-toggle.on {
  background: var(--accent-soft);
}
.notify-toggle-knob {
  width: 36rpx;
  height: 36rpx;
  border-radius: 50%;
  background: var(--text);
  transition: transform 0.2s ease, background 0.2s ease;
}
.notify-toggle.on .notify-toggle-knob {
  transform: translateX(32rpx);
  background: var(--accent-ink, #000000);
}

.notify-choice {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 16rpx 0;
  border-top: 1rpx solid var(--line);
}
.notify-choice:first-of-type {
  border-top: none;
}
.notify-choice.disabled {
  opacity: 0.45;
}
.notify-choice-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}
.notify-choice-label {
  color: var(--text);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.45;
}
.notify-choice.active .notify-choice-label {
  color: var(--accent-soft);
  font-weight: 600;
}
.notify-choice-desc {
  color: var(--dim);
  font-size: calc(21rpx * var(--font-scale));
  line-height: 1.5;
}
.notify-check {
  flex: none;
  width: 40rpx;
  height: 40rpx;
  border-radius: 50%;
  border: 2rpx solid var(--line-strong);
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
}
.notify-check.on {
  border-color: transparent;
  background: var(--accent-soft);
}
.notify-check-mark {
  color: var(--accent-ink, #000000);
  font-size: calc(24rpx * var(--font-scale));
  font-weight: 700;
  line-height: 1;
}
</style>
