<template>
  <view class="page pair-page content-page" :class="[{ 'theme-light': store.theme === 'light' }, 'accent-' + store.accent, 'btn-scheme-' + store.buttonScheme, 'font-' + store.fontSize, 'contrast-' + store.contrast, 'saturation-' + store.saturation]">
    <view v-if="addMode" class="topbar">
      <view class="back" @click="goBack"><view class="back-arrow"></view></view>
      <text class="title">{{ t('添加电脑') }}</text>
    </view>

    <view class="pair-head">
      <image class="logo" src="/static/icons/192.png" mode="aspectFit" />
      <text class="pair-title">{{ addMode ? t('连接另一台电脑') : t('连接 Pilot') }}</text>
      <text class="pair-sub">{{ t('在电脑的「Pilot → 手机配对」里生成二维码，用手机扫描即可连接。') }}</text>
    </view>

    <view v-if="store.pairing && !addMode" class="card paired-card">
      <text class="card-title">{{ t('已连接{v1}', { v1: store.deviceName || t('电脑') }) }}</text>
      <text class="muted">{{ t('这台手机已经完成配对。') }}</text>
      <button class="btn primary" @click="goSessions">{{ t('进入会话列表') }}</button>
    </view>

    <view v-else class="card">
      <text class="card-title">{{ webRuntime ? t('粘贴配对链接') : t('扫码配对') }}</text>
      <button v-if="!webRuntime" class="btn primary big block" :disabled="store.pairBusy" @click="scan">
        {{ store.pairBusy ? t('正在配对…') : t('扫描电脑上的二维码') }}
      </button>
      <text v-if="!webRuntime" class="muted center">{{ t('扫不上？点电脑上二维码旁边的小字放大，或把电脑上的配对链接复制过来，粘贴到下面。') }}</text>
      <text v-else class="muted">{{ t('浏览器里不能直接调摄像头扫码，把电脑上的配对链接粘贴到下方即可。') }}</text>

      <view class="divider"><text>{{ t('或输入唯一码直连') }}</text></view>
      <view class="code-form">
        <input
          v-model="codeInput"
          class="code-input"
          type="text"
          :maxlength="20"
          :placeholder="t('9 位数字唯一码')"
        />
        <input
          v-model="passwordInput"
          class="code-input"
          :maxlength="14"
          auto-capitalize="characters"
          :placeholder="t('6 位动态密码（每 5 分钟更换）')"
        />
        <button class="btn primary big block" :disabled="store.pairBusy || !codeInput || !passwordInput" @click="confirmCode">
          {{ store.pairBusy ? t('正在配对…') : t('用唯一码连接') }}
        </button>
        <text class="muted center">{{ t('唯一码和密码在电脑的「手机配对」里，输入后会自动完成连接，无需在电脑上确认。') }}</text>
      </view>

      <view class="divider"><text>{{ t('或粘贴配对链接') }}</text></view>
      <textarea
        v-model="link"
        class="link-input"
        :placeholder="t('粘贴配对链接，例如 https://…/#p=…')"
        :maxlength="-1"
        auto-height
      />
      <view class="row-actions">
        <button class="btn ghost" @click="paste">{{ t('从剪贴板粘贴') }}</button>
        <button class="btn ghost" :disabled="!link.trim()" @click="applyLink(link)">{{ t('解析链接') }}</button>
      </view>

      <view v-if="preview" class="preview">
        <view class="preview-row">
          <text class="preview-label">{{ t('电脑') }}</text>
          <text class="preview-value">{{ preview.deviceName }}</text>
        </view>
        <view class="preview-row">
          <text class="preview-label">{{ t('中继') }}</text>
          <text class="preview-value">{{ relayHost }}</text>
        </view>
        <view class="preview-row">
          <text class="preview-label">{{ t('手机名称') }}</text>
          <input v-model="phoneName" class="preview-input" :maxlength="40" />
        </view>
        <button class="btn primary big block" :disabled="store.pairBusy" @click="confirm">
          {{ store.pairBusy ? t('正在配对…') : t('开始配对') }}
        </button>
      </view>
    </view>

    <view v-if="errorText" class="error-box">{{ errorText }}</view>

    <view class="tips">
      <text class="tip">{{ t('· 配对后自动保持登录，App 重启也不用重新扫码。') }}</text>
      <text class="tip">{{ t('· 可以添加多台电脑，在会话页或设置里随时切换。') }}</text>
      <text class="tip">{{ t('· 只有连续 7 天完全没有使用时，才需要重新扫码。') }}</text>
      <text class="tip">{{ t('· 消息在手机与电脑之间端到端加密，中继只转发密文。') }}</text>
    </view>
    <app-dialog-host />
  </view>
</template>

<script>
import AppDialogHost from '../../components/app-dialog-host/app-dialog-host.vue'
import { pairingPayloadFromText } from '../../lib/pairing.js'
import { isWebRuntime } from '../../lib/platform.js'
import { defaultPhoneName } from '../../lib/storage.js'
import { init, pairWithCode, pairWithPayload, store, updatePhoneName } from '../../store/index.js'
import { t } from '../../lib/i18n.js'
import { closeSplash } from '../../lib/splash.js'

export default {
  components: { AppDialogHost },
  data() {
    return {
      addMode: false,
      link: '',
      codeInput: '',
      passwordInput: '',
      preview: null,
      phoneName: defaultPhoneName(),
      error: ''
    }
  },
  computed: {
    store() {
      return store
    },
    errorText() {
      return this.error || store.pairError || ''
    },
    relayHost() {
      if (!this.preview) return ''
      const match = /^(?:wss?|https?):\/\/([^/?#]+)/i.exec(this.preview.relayUrl)
      return match ? match[1] : this.preview.relayUrl
    },
    /** 网页版（H5 / PWA）：浏览器拿不到摄像头扫码，主路径是粘贴链接。 */
    webRuntime() {
      return isWebRuntime()
    }
  },
  onLoad(options) {
    this.addMode = String(options?.add || '') === '1'
    init()
    this.error = store.pairError || ''
    // H5 扫码进来时地址是 #/pages/pair/index?p=…（首屏自愈块把裸 #p= 改写成路由）。
    // uni 会把 query 解析进 options，所以先看 options.p，再回退到扫地址栏。
    const pushed = typeof options?.p === 'string' ? options.p.trim() : ''
    if (pushed) this.applyLink(pushed)
    else this.parseHash()
  },
  onReady() {
    // 配对页是未配对时的首页，渲染完成后最后关一次启动图。
    closeSplash()
  },
  methods: {
    parseHash() {
      if (typeof location === 'undefined') return
      const href = String(location.href || '')
      const marker = href.indexOf('#p=')
      if (marker >= 0) {
        this.applyLink(href.slice(marker))
        return
      }
      // 路由形式的配对链接：#/pages/pair/index?p=<base64url>。
      const pushed = /[?&]p=([A-Za-z0-9_-]+)/.exec(href)
      if (pushed) this.applyLink(pushed[1])
    },
    applyLink(text) {
      this.error = ''
      try {
        this.preview = pairingPayloadFromText(text)
        this.phoneName = this.phoneName || defaultPhoneName()
        if (typeof location !== 'undefined' && location.hash) {
          try {
            // 只抹掉载荷，不能退回 location.pathname：H5 是 hash 路由，
            // 清掉整段 hash 等于把应用踢回「找不到页面」的空白状态。
            const keep = this.webRuntime ? '#/pages/pair/index' : location.pathname
            history.replaceState(null, '', keep)
          } catch {
            // ignore
          }
        }
        return true
      } catch (error) {
        this.preview = null
        this.error = error?.message || String(error)
        return false
      }
    },
    scan() {
      this.error = ''
      try {
        uni.scanCode({
          onlyFromCamera: false,
          scanType: ['qrCode'],
          success: (result) => {
            const text = result?.result || result?.path || ''
            if (!text) {
              this.error = t("没有识别到二维码内容")
              return
            }
            this.link = text
            // 扫码只解析并展示预览，等用户自己点「开始配对」：自动配对会在
            // 二维码刚进镜头、还没对准时就触发跳转，反而更难扫到。
            this.applyLink(text)
          },
          fail: (error) => {
            this.error = error?.errMsg?.includes('cancel')
              ? ''
              : t("当前环境不支持扫码，请粘贴配对链接")
          }
        })
      } catch {
        this.error = t("当前环境不支持扫码，请粘贴配对链接")
      }
    },
    async paste() {
      // H5 没有 uni.getClipboardData；浏览器里先用 Clipboard API（需 HTTPS + 用户手势）。
      if (this.webRuntime && typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
        try {
          const text = String((await navigator.clipboard.readText()) || '').trim()
          if (text) {
            this.link = text
            this.applyLink(text)
            return
          }
          this.error = t("剪贴板是空的")
          return
        } catch {
          // 权限被拒（非 HTTPS 或用户拒绝）：退回下方的手动粘贴。
          this.error = t("读取剪贴板失败，请手动粘贴")
          return
        }
      }
      try {
        uni.getClipboardData({
          success: (result) => {
            const text = String(result?.data || '').trim()
            if (!text) {
              this.error = t("剪贴板是空的")
              return
            }
            this.link = text
            this.applyLink(text)
          },
          fail: () => {
            this.error = t("读取剪贴板失败，请手动粘贴")
          }
        })
      } catch {
        this.error = t("读取剪贴板失败，请手动粘贴")
      }
    },
    async confirm() {
      if (!this.preview || store.pairBusy) return
      this.error = ''
      updatePhoneName(this.phoneName)
      const ok = await pairWithPayload(this.preview)
      if (!ok) {
        this.error = store.pairError || t("配对失败，请重新生成二维码再试")
        return
      }
      uni.showToast({ title: this.addMode ? t("已添加电脑") : t("配对成功"), icon: 'none' })
      if (this.addMode) {
        setTimeout(() => this.goBack(), 500)
        return
      }
      uni.reLaunch({ url: '/pages/sessions/index' })
    },
    async confirmCode() {
      if (store.pairBusy) return
      this.error = ''
      updatePhoneName(this.phoneName)
      const ok = await pairWithCode({
        code: this.codeInput,
        password: this.passwordInput
      })
      if (!ok) {
        this.error = store.pairError || t("唯一码或密码不正确")
        return
      }
      uni.showToast({ title: this.addMode ? t("已添加电脑") : t("配对成功"), icon: 'none' })
      if (this.addMode) {
        setTimeout(() => this.goBack(), 500)
        return
      }
      uni.reLaunch({ url: '/pages/sessions/index' })
    },
    goSessions() {
      uni.reLaunch({ url: '/pages/sessions/index' })
    },
    goBack() {
      const pages = getCurrentPages()
      if (Array.isArray(pages) && pages.length > 1) {
        uni.navigateBack()
      } else {
        uni.reLaunch({ url: '/pages/settings/index' })
      }
    }
  }
}
</script>

<style>
.pair-head {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-bottom: 40rpx;
}
/* App 品牌图标：白底黑色 P + 右下角黑点，圆角与图标自身的 14.5/64 比例对齐（112rpx×0.226≈26rpx）。
   阴影用中性灰而不是绿色：白底图标配绿晕会读成「绿色 logo」，深色主题下尤其明显。 */
.logo {
  width: 112rpx;
  height: 112rpx;
  border-radius: 26rpx;
  box-shadow: 0 12rpx 30rpx rgba(0, 0, 0, 0.28);
}
.pair-title {
  margin-top: 28rpx;
  color: var(--text-strong);
  font-size: calc(40rpx * var(--font-scale));
  font-weight: 600;
}
.pair-sub {
  margin-top: 14rpx;
  color: var(--muted);
  font-size: calc(26rpx * var(--font-scale));
  line-height: 1.6;
  text-align: center;
}
.paired-card {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}
.big {
  height: 92rpx;
  line-height: calc(92rpx * var(--font-scale));
  font-size: calc(30rpx * var(--font-scale));
}
.divider {
  display: flex;
  align-items: center;
  gap: 18rpx;
  margin: 32rpx 0 22rpx;
  color: var(--dim);
  font-size: calc(24rpx * var(--font-scale));
}
.divider::before,
.divider::after {
  content: '';
  flex: 1;
  height: 1rpx;
  background: var(--line);
}
.link-input {
  width: 100%;
  box-sizing: border-box;
  min-height: 130rpx;
  padding: 20rpx;
  background: var(--input-bg);
  border-radius: 16rpx;
  color: var(--text);
  font-size: calc(25rpx * var(--font-scale));
  line-height: 1.5;
}
.code-form {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}
.code-input {
  width: 100%;
  box-sizing: border-box;
  height: 88rpx;
  padding: 0 22rpx;
  background: var(--input-bg);
  border-radius: 16rpx;
  color: var(--text);
  font-size: calc(30rpx * var(--font-scale));
  letter-spacing: 4rpx;
}
.row-actions {
  display: flex;
  gap: 18rpx;
  margin-top: 20rpx;
}
.row-actions .btn {
  flex: 1;
  height: var(--btn-h-md);
  font-size: var(--btn-font-md);
}
.preview {
  margin-top: 30rpx;
  padding: 20rpx 22rpx;
  border-radius: 16rpx;
  background: var(--bg-soft);
}
.preview-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
  padding: 12rpx 0;
}
.preview-label {
  color: var(--muted);
  font-size: calc(26rpx * var(--font-scale));
  width: 140rpx;
  flex-shrink: 0;
}
.preview-value {
  color: var(--text);
  font-size: calc(26rpx * var(--font-scale));
  flex: 1;
  text-align: right;
  word-break: break-all;
}
.preview-input {
  flex: 1;
  text-align: right;
  color: var(--text);
  font-size: calc(26rpx * var(--font-scale));
  background: transparent;
}
.preview .big {
  margin-top: 22rpx;
}
.center {
  display: block;
  text-align: center;
  margin-top: 16rpx;
}
.error-box {
  margin: 0 0 24rpx;
  padding: 20rpx 24rpx;
  border-radius: 16rpx;
  background: rgba(201, 146, 141, 0.12);
  color: var(--danger);
  font-size: calc(25rpx * var(--font-scale));
  line-height: 1.55;
}
.theme-light .error-box {
  color: var(--danger);
}
.tips {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  padding: 6rpx 8rpx;
}
.tip {
  color: var(--dim);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.55;
}
</style>
