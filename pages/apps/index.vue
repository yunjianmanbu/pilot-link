<template>
  <!-- 应用列表：电脑端「应用」页启用了几个，这里就有几张卡片。
       页面定义留在电脑端，手机端只负责画出来，所以列表页不认任何业务字段。 -->
  <view class="page-host" :class="[{ 'theme-light': store.theme === 'light' }, 'accent-' + store.accent, 'btn-scheme-' + store.buttonScheme, 'font-' + store.fontSize, 'contrast-' + store.contrast, 'saturation-' + store.saturation]">
    <view class="apps-page">
      <view class="apps-topbar">
        <view class="apps-back" @click="back"><view class="back-arrow"></view></view>
        <view class="apps-titles">
          <text class="apps-title">{{ t('应用') }}</text>
          <text class="apps-subtitle">{{ subtitle }}</text>
        </view>
        <text class="apps-action" @click="reload">{{ t('刷新') }}</text>
      </view>

      <scroll-view class="apps-scroll" scroll-y :show-scrollbar="false">
        <view class="apps-body">
          <view v-if="loading && !apps.length" class="apps-empty">
            <text class="apps-empty-title">{{ t('正在读取…') }}</text>
          </view>

          <view v-else-if="error" class="apps-empty">
            <text class="apps-empty-title">{{ error }}</text>
            <text class="apps-empty-hint">{{ t('连上电脑后点「刷新」再试。') }}</text>
            <text class="apps-retry" @click="reload">{{ t('刷新') }}</text>
          </view>

          <!-- 电脑端没打开工作区时列表必然是空的，但这不是「没装应用」：
               原因写在卡片里，省得用户去电脑上翻应用页。 -->
          <view v-else-if="!apps.length" class="apps-empty">
            <text class="apps-empty-title">{{ hint || t('电脑端还没有可用的应用') }}</text>
            <text class="apps-empty-hint">
              {{ t('应用在电脑端「应用」页启用后才会出现在这里；它和插件是两回事。') }}
            </text>
          </view>

          <!-- 三列网格：手机屏宽下每列约 220rpx，只放得下「类型 + 名称 + 一句说明」。
               动作名改成个数，否则每个动作一个药丸，一行两个就溢出了。 -->
          <view
            v-for="app in apps"
            :key="app.id"
            class="app-card"
            :class="{ 'is-off': !app.enabled }"
            @click="openApp(app)"
          >
            <view class="app-head">
              <!-- logo：app.json 里设了图片就画图片，设了 emoji/短词就画字，什么都没设就画名字首字。
                   三列布局下卡片只有 ~220rpx，logo 固定在 56rpx 见方。 -->
              <view class="app-logo" :style="logoStyle(app)">
                <image v-if="app.iconData" :src="app.iconData" class="app-logo-img" mode="aspectFill" />
                <text v-else class="app-logo-text">{{ appLogoGlyph(app) }}</text>
              </view>
              <text class="app-badge">{{ app.type === 'web' ? t('网页应用') : t('小程序') }}</text>
            </view>
            <text class="app-title">{{ app.title }}</text>
            <text v-if="app.description" class="app-desc">{{ app.description }}</text>
            <view class="app-foot">
              <text v-if="!app.enabled" class="app-note">{{ t('未启用') }}</text>
              <text v-else-if="app.actions.length" class="app-note">{{ t('{v1} 个动作', { v1: app.actions.length }) }}</text>
              <!-- 卡片整卡可点（打开应用），所以这个按钮必须 stop，否则一次跳两个页面。 -->
              <view
                class="app-pilot"
                :class="{ 'is-busy': pilotId === app.id }"
                @click.stop="pilotApp(app)"
              >
                {{ pilotId === app.id ? t('启动中…') : t('Pilot 改造') }}
              </view>
            </view>
          </view>
        </view>
      </scroll-view>
    </view>
  </view>
</template>

<script>
import { LONG_TIMEOUT } from '../../lib/client.js'
import { openWebPreview } from '../../lib/files.js'
import { appLogoColor, appLogoGlyph, normalizeAppList } from '../../lib/mini-app.js'
import { init, onAppShow, request, startAppChat, store } from '../../store/index.js'
import { t } from '../../lib/i18n.js'

export default {
  data() {
    return {
      apps: [],
      hint: '',
      available: true,
      loading: false,
      error: '',
      loaded: false,
      // 正在准备改造会话的应用 id：按钮显示「启动中…」，同时挡住连点。
      pilotId: '',
      seq: 0
    }
  },
  computed: {
    store() {
      return store
    },
    subtitle() {
      if (this.loading && !this.loaded) return t('正在读取应用…')
      if (!this.available) return t('电脑端未就绪')
      if (!this.apps.length) return t('电脑端没有启用应用')
      return t('{v1} 个可用', { v1: this.apps.length })
    }
  },
  onLoad() {
    try {
      init()
    } catch (error) {
      console.error('[pilot] 应用页初始化失败', error)
    }
    void this.load()
  },
  onShow() {
    onAppShow()
    // 从上一次进入时可能已经过了很久，回到页面就静默重读一次；
    // 首次进入时 onLoad 已经在读，不重复发。
    if (this.loaded && !this.loading) void this.load()
  },
  methods: {
    t,
    appLogoGlyph,
    /** 图片 logo 不再上底色；文字 logo 用按 id 算出的固定色，别让同一应用换页就变色。 */
    logoStyle(app) {
      if (app.iconData) return { background: 'transparent' }
      return { background: `${appLogoColor(app.id)}1f`, color: appLogoColor(app.id) }
    },
    async load() {
      if (this.loading) return
      if (store.connectionState !== 'connected') {
        this.loaded = true
        this.error = t('电脑连接已断开，请回到会话页重连后重试。')
        return
      }
      const seq = ++this.seq
      this.loading = true
      this.error = ''
      try {
        const data = await request('apps.list', {}, LONG_TIMEOUT)
        if (seq !== this.seq) return
        const list = normalizeAppList(data)
        this.apps = list.apps
        this.available = list.available
        this.hint = list.hint
        this.loaded = true
      } catch (error) {
        if (seq !== this.seq) return
        const message = String(error?.message || t('读取应用失败'))
        this.apps = []
        this.loaded = true
        // 旧版电脑端不认识 apps.list：这是版本落后，不是网络问题。
        this.error = /手机端不支持|not supported/i.test(message)
          ? t('电脑端版本过低，请先在电脑上更新 Pilot')
          : message
      } finally {
        if (seq === this.seq) this.loading = false
      }
    },
    reload() {
      void this.load()
    },
    openApp(app) {
      // 绑了链接的应用（H5 / 网关地址）：点开就是那个网页，在本机内置预览页里加载。
      // 这是「不做小程序、直接做一个 H5」的入口，手机上不再需要电脑端配合。
      if (app.url) {
        openWebPreview(app.url, app.title).catch((error) => {
          uni.showToast({ title: String(error?.message || t('网页加载失败，可以点右上角用浏览器打开')), icon: 'none' })
        })
        return
      }
      // 网页应用自带 HTML，由电脑端的浏览器或内置浏览器打开；手机上只能提示。
      if (app.type === 'web') {
        uni.showModal({
          title: t('网页应用'),
          content: t('这个应用自带网页，请在电脑上用浏览器或客户端内置浏览器打开。'),
          showCancel: false,
          confirmText: t('知道了')
        })
        return
      }
      uni.navigateTo({ url: `/pages/apps/detail?pluginId=${encodeURIComponent(app.id)}` })
    },
    /**
     * 「Pilot 改造」：以这个应用的目录为工作区开一个新对话，开场白由电脑端给
     * （两端共用 shared/app-chat.ts 的那段文案）。
     */
    async pilotApp(app) {
      if (this.pilotId) return
      if (store.connectionState !== 'connected') {
        uni.showToast({ title: t('电脑连接已断开，请回到会话页重连'), icon: 'none' })
        return
      }
      this.pilotId = app.id
      try {
        await startAppChat(app.id)
        uni.navigateTo({ url: '/pages/chat/index?new=1' })
      } catch (error) {
        const message = String(error?.message || t('打开改造会话失败'))
        // 旧版电脑端不认识 apps.chat：这是版本落后，不是手机端坏了。
        uni.showToast({
          title: /手机端不支持|not supported|不支持该操作/i.test(message)
            ? t('电脑端版本过低，请先在电脑上更新 Pilot')
            : message,
          icon: 'none'
        })
      } finally {
        this.pilotId = ''
      }
    },
    back() {
      try {
        if (getCurrentPages().length > 1) {
          uni.navigateBack()
          return
        }
      } catch {
        // ignore
      }
      uni.reLaunch({ url: '/pages/sessions/index' })
    }
  }
}
</script>

<style>
.page-host {
  min-height: 100vh;
  background: var(--bg);
}
.apps-page {
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
  padding: calc(var(--status-bar-height) + 20rpx) 28rpx 0;
  box-sizing: border-box;
}
.apps-topbar {
  display: flex;
  align-items: center;
  gap: 10rpx;
  padding: 4rpx 2rpx 18rpx;
  flex-shrink: 0;
}
.apps-back {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56rpx;
  height: 56rpx;
  align-self: flex-start;
  margin-top: -3rpx;
  margin-right: 2rpx;
  color: var(--accent-soft);
  flex-shrink: 0;
}
.apps-titles {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.apps-title {
  color: var(--text-strong);
  font-size: calc(34rpx * var(--font-scale));
  font-weight: 650;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.apps-subtitle {
  color: var(--muted);
  font-size: calc(23rpx * var(--font-scale));
  margin-top: 6rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.apps-action {
  height: var(--btn-h-sm);
  padding: 0 var(--btn-pad-sm);
  border-radius: var(--btn-radius-pill);
  background: var(--surface);
  color: var(--accent-soft);
  font-size: var(--btn-font-sm);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-shadow: var(--control-shadow);
}
.apps-action:active {
  background: var(--hover-strong);
}
.apps-scroll {
  flex: 1;
  min-height: 0;
}
.apps-body {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18rpx;
  padding-bottom: 60rpx;
}
/* 三列里每张卡只有 ~220rpx 宽，卡片的通用内边距（26rpx）会把文字挤到 85px，
   所以这里用更小的内边距与圆角，字号也按列宽收一档。 */
.app-card {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  min-width: 0;
  min-height: 196rpx;
  padding: 20rpx 16rpx;
  border-radius: var(--card-radius-sm);
  background: var(--surface);
  box-shadow: var(--card-shadow);
  box-sizing: border-box;
}
.app-card:active {
  background: var(--hover);
}
.app-card.is-off {
  opacity: 0.62;
}
.app-head {
  display: flex;
  align-items: center;
  gap: 8rpx;
  flex-wrap: wrap;
}
/* logo 方块：文字版用 15% 透明度的同色底，图片版依靠自身不透明像素。 */
.app-logo {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56rpx;
  height: 56rpx;
  border-radius: 14rpx;
  overflow: hidden;
  flex-shrink: 0;
}
.app-logo-img {
  width: 56rpx;
  height: 56rpx;
}
.app-logo-text {
  font-size: calc(30rpx * var(--font-scale));
  line-height: 1;
  font-weight: 600;
}
.app-title {
  color: var(--text-strong);
  font-size: calc(26rpx * var(--font-scale));
  font-weight: 600;
  line-height: 1.32;
  /* 名称最多两行：三列宽下长名字单行截断会看不出是什么。 */
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  word-break: break-word;
}
.app-badge {
  padding: 0 8rpx;
  height: 30rpx;
  line-height: 30rpx;
  border-radius: 999rpx;
  background: var(--pause-soft);
  color: var(--pause);
  font-size: calc(18rpx * var(--font-scale));
  flex-shrink: 0;
}
.app-desc {
  color: var(--muted);
  font-size: calc(22rpx * var(--font-scale));
  line-height: 1.45;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  word-break: break-word;
}
/* 底部一律贴齐：同一排卡片即使有的写了说明、有的没写，底边也在一条线上。 */
.app-foot {
  margin-top: auto;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}
.app-note {
  color: var(--dim);
  font-size: calc(20rpx * var(--font-scale));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 「Pilot 改造」：卡片里唯一的主动作，用主题色渐变与正文区分开。 */
.app-pilot {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 46rpx;
  border-radius: 999rpx;
  background: var(--accent-gradient);
  color: var(--accent-ink);
  font-size: calc(20rpx * var(--font-scale));
  font-weight: 600;
  flex-shrink: 0;
  box-shadow: 0 4rpx 12rpx var(--accent-glow);
}
.app-pilot:active {
  opacity: 0.82;
}
.app-pilot.is-busy {
  opacity: 0.55;
}
.apps-empty {
  /* 空态、加载态不是一个卡片，要占满整行，不能被网格挤进第一列。 */
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column;
  gap: 14rpx;
  padding: 80rpx 20rpx;
  align-items: center;
  text-align: center;
}
.apps-empty-title {
  color: var(--text);
  font-size: calc(28rpx * var(--font-scale));
  font-weight: 600;
}
.apps-empty-hint {
  color: var(--muted);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.6;
}
.apps-retry {
  margin-top: 10rpx;
  padding: 12rpx 34rpx;
  border-radius: 999rpx;
  background: var(--surface);
  color: var(--accent-soft);
  font-size: calc(25rpx * var(--font-scale));
  box-shadow: var(--control-shadow);
}
</style>
