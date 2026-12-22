<template>
  <!-- 通用应用页：只读电脑端给的页面定义（app.json）渲染原生组件，
       不加载任何远端页面。首页数据按视图协议画成汇总 + 列表，
       操作按钮点开就是一张表单，字段类型见 lib/mini-app.js 的 MINI_APP_FIELD_TYPES。 -->
  <view class="page-host" :class="[{ 'theme-light': store.theme === 'light' }, 'accent-' + store.accent, 'btn-scheme-' + store.buttonScheme, 'font-' + store.fontSize, 'contrast-' + store.contrast, 'saturation-' + store.saturation]">
    <view v-if="renderError" class="page-error">
      <text class="page-error-title">{{ t('页面渲染失败') }}</text>
      <text class="page-error-hint">{{ renderError }}</text>
      <text class="page-error-back" @click="back">{{ t('返回') }}</text>
    </view>

    <view v-else class="app-page">
      <view class="app-topbar">
        <view class="app-back" @click="back"><view class="back-arrow"></view></view>
        <!-- 详情页的 logo 与列表卡片同一个：app.json 里设了什么这里就画什么。 -->
        <view v-if="spec" class="app-logo" :style="logoStyle">
          <image v-if="spec.iconData" :src="spec.iconData" class="app-logo-img" mode="aspectFill" />
          <text v-else class="app-logo-text">{{ logoGlyph }}</text>
        </view>
        <view class="app-titles">
          <text class="app-title">{{ title }}</text>
          <text class="app-subtitle">{{ subtitle }}</text>
        </view>
        <!-- 「Pilot 改造」：把这个应用的目录当工作区开一个新对话，用户接着说怎么改。 -->
        <view class="app-pilot" :class="{ 'is-busy': pilotBusy }" @click="pilotApp">
          {{ pilotBusy ? t('启动中…') : t('Pilot 改造') }}
        </view>
        <text class="app-refresh" @click="refresh">{{ t('刷新') }}</text>
      </view>

      <scroll-view
        class="app-scroll"
        scroll-y
        :show-scrollbar="false"
        :refresher-enabled="true"
        :refresher-triggered="refreshing"
        @refresherrefresh="onPullRefresh"
      >
        <view class="app-body">
          <view v-if="error" class="app-empty">
            <text class="app-empty-title">{{ error }}</text>
            <text class="app-empty-hint">{{ t('连上电脑后点「刷新」再试。') }}</text>
          </view>

          <view v-else-if="loading && !loaded" class="app-empty">
            <text class="app-empty-title">{{ t('正在读取…') }}</text>
          </view>

          <template v-else>
            <view v-if="!enabled" class="app-banner">
              {{ t('这个应用还没在电脑端启用，先到电脑上的「应用」页打开它。') }}
            </view>
            <view v-if="hint" class="app-banner">{{ hint }}</view>

            <view v-if="summary.length" class="summary-grid">
              <view v-for="(item, index) in summary" :key="index" class="summary-cell">
                <text class="summary-label">{{ item.label }}</text>
                <text class="summary-value" :class="item.tone">{{ item.value }}</text>
              </view>
            </view>

            <view v-if="actions.length" class="action-row">
              <text
                v-for="action in actions"
                :key="action.id"
                class="action-btn"
                :class="{ active: formActionId === action.id }"
                @click="openForm(action)"
              >{{ action.label }}</text>
            </view>

            <!-- 表单就地展开：应用的动作都很短，跳一个页面再填会让记账变慢。 -->
            <view v-if="formAction" class="form-card">
              <view class="form-head">
                <text class="form-title">{{ formAction.label }}</text>
                <text class="form-close" @click="closeForm">×</text>
              </view>
              <view v-for="field in visibleFields(formAction)" :key="field.key" class="field">
                <text class="field-label">
                  {{ field.label }}<text v-if="field.required" class="field-required"> *</text>
                </text>

                <picker
                  v-if="field.type === 'select'"
                  :range="optionLabels(field)"
                  :value="optionIndex(field)"
                  @change="onPick(field, $event)"
                >
                  <view class="field-input field-picker">
                    <text :class="labelOf(field) ? 'field-value' : 'field-placeholder'">
                      {{ labelOf(field) || t('请选择') }}
                    </text>
                    <text class="field-caret">▾</text>
                  </view>
                </picker>

                <picker
                  v-else-if="field.type === 'date'"
                  mode="date"
                  :value="values[field.key]"
                  :start="dateStart(field)"
                  :end="dateEnd(field)"
                  @change="onPickDate(field, $event)"
                >
                  <view class="field-input field-picker">
                    <text class="field-value">{{ values[field.key] || t('请选择') }}</text>
                    <text class="field-caret">▾</text>
                  </view>
                </picker>

                <!-- 时刻用原生时间选择器：预约、排班的时段靠它才能被插件直接比较，
                     手写「下午三点」插件算不了冲突。 -->
                <picker
                  v-else-if="field.type === 'time'"
                  mode="time"
                  :value="values[field.key]"
                  @change="onPickTime(field, $event)"
                >
                  <view class="field-input field-picker">
                    <text class="field-value">{{ values[field.key] || t('请选择时间') }}</text>
                    <text class="field-caret">▾</text>
                  </view>
                </picker>

                <!-- 日期时间 = 日历 + 时钟两个原生 picker：协议里它是一个值，
                     但手机上没有任何单个控件能一次选完，拆成两下点击比让人手敲强。 -->
                <view v-else-if="field.type === 'datetime'" class="field-datetime">
                  <picker
                    mode="date"
                    :value="datePart(field)"
                    :start="dateStart(field)"
                    :end="dateEnd(field)"
                    @change="onPickDateTime(field, $event, 'date')"
                  >
                    <view class="field-input field-picker">
                      <text :class="datePart(field) ? 'field-value' : 'field-placeholder'">
                        {{ datePart(field) || t('选择日期') }}
                      </text>
                      <text class="field-caret">▾</text>
                    </view>
                  </picker>
                  <picker
                    mode="time"
                    :value="timePart(field)"
                    @change="onPickDateTime(field, $event, 'time')"
                  >
                    <view class="field-input field-picker">
                      <text :class="timePart(field) ? 'field-value' : 'field-placeholder'">
                        {{ timePart(field) || t('选择时间') }}
                      </text>
                      <text class="field-caret">▾</text>
                    </view>
                  </picker>
                </view>

                <!-- 开关没有输入框：默认关，打开就是明确表态，不用再区分「没填」。 -->
                <switch
                  v-else-if="field.type === 'switch'"
                  class="field-switch"
                  :checked="values[field.key] === true"
                  @change="onToggle(field, $event)"
                />

                <!-- 图片字段：报告单、票据这类「值不由用户手打」的字段。
                     选图走 uni.chooseImage（相册 + 拍照），压缩后只留 data URL；
                     同一份 data URL 既当缩略图也当提交值，省一次临时文件读取。
                     没有它，声明了 image 字段的应用在手机上会整段消失。 -->
                <view v-else-if="field.type === 'image'" class="field-image">
                  <view v-if="imagePreviews[field.key]" class="image-thumb-wrap">
                    <image
                      :src="imagePreviews[field.key]"
                      class="image-thumb"
                      mode="aspectFill"
                      @click="pickImage(field)"
                    />
                    <text class="image-clear" @click="clearImage(field)">×</text>
                  </view>
                  <view class="image-pick" @click="pickImage(field)">
                    <text class="image-pick-text">
                      {{ imagePreviews[field.key] ? t('重新选图') : t('拍照 / 选图') }}
                    </text>
                    <text class="image-pick-hint">{{ imageHintOf(field) }}</text>
                  </view>
                </view>

                <textarea
                  v-else-if="field.type === 'textarea'"
                  v-model="values[field.key]"
                  class="field-input field-textarea"
                  :placeholder="field.hint || ''"
                  placeholder-class="field-placeholder"
                  auto-height
                />

                <input
                  v-else
                  v-model="values[field.key]"
                  class="field-input"
                  :type="inputType(field)"
                  :placeholder="field.hint || ''"
                  placeholder-class="field-placeholder"
                />
              </view>
              <text v-if="formError" class="form-error">{{ formError }}</text>
              <text class="form-submit" :class="{ busy: submitting }" @click="submit">
                {{ submitting ? t('提交中…') : t('提交') }}
              </text>
            </view>

            <!-- 记录一多就靠搜索找：只在列表超过三条时才出现，不要占住新用户的视线。
                 应用声明了 home.search 时一直显示：否则用户只能搜到第一页里的记录，
                 真正想找的那条明明在电脑上有，手机上却「不存在」。 -->
            <view v-if="items.length > 3 || searchable" class="search">
              <input
                v-model="keyword"
                class="search-input"
                type="text"
                :placeholder="t('搜姓名、备注或金额')"
                placeholder-class="field-placeholder"
                confirm-type="search"
              />
              <text v-if="keyword" class="search-clear" @click="clearKeyword">×</text>
            </view>

            <view v-if="visibleItems.length" class="list">
              <view v-for="(item, index) in visibleItems" :key="index" class="row" :class="{ expandable: item.fields.length, open: isRowOpen(item, index) }" @click="toggleRow(item, index)">
                <!-- 分组标题（如「2026-12-03」）：记录一多时靠它分段。
                     作为行内第一格并撑满一整行，不额外包一层容器——列表是 flex-wrap，
                     多一层容器会把 .row + .row 的分隔线打乱。 -->
                <text v-if="isGroupStart(item, index)" class="row-group">{{ item.group }}</text>
                <view class="row-main">
                  <text class="row-title">{{ item.title }}</text>
                  <text v-if="item.sub" class="row-sub">{{ item.sub }}</text>
                </view>
                <text v-if="item.amount" class="row-amount" :class="item.tone">{{ item.amount }}</text>
                <!-- 有详情时才出现的小三角：告诉用户这行能点开。 -->
                <text v-if="item.fields.length" class="row-caret">{{ isRowOpen(item, index) ? '▴' : '▾' }}</text>
                <!-- 行内动作：点这一行就打开对应表单，并把这条记录的 id 预填进去，
                     不必在最多 40 项的下拉里找。 -->
                <view v-if="item.actions.length" class="row-actions">
                  <text
                    v-for="act in item.actions"
                    :key="act.action"
                    class="row-action"
                    @click.stop="openRowAction(act)"
                  >{{ act.label }}</text>
                </view>
                <!-- 一条记录的其余字段：标题/副标题/金额装不下的部分都在这里，
                     展开才画，不展开不占地方。 -->
                <view v-if="isRowOpen(item, index)" class="row-detail">
                  <view v-for="(field, at) in item.fields" :key="at" class="detail-line">
                    <text class="detail-label">{{ field.label }}</text>
                    <text class="detail-value">{{ field.value }}</text>
                  </view>
                </view>
              </view>
            </view>

            <view v-else-if="!loading && keyword" class="app-empty">
              <text class="app-empty-title">{{ t('没有匹配的记录') }}</text>
              <text class="app-empty-hint">{{ t('换个关键词试试，或者清空搜索。') }}</text>
            </view>

            <view v-else-if="!loading" class="app-empty">
              <text class="app-empty-title">{{ empty.title || t('还没有记录') }}</text>
              <text v-if="empty.hint" class="app-empty-hint">{{ empty.hint }}</text>
            </view>

            <!-- 加载更多：只有插件说了「后面还有」（more: true）才出现。
                 不做自动滚到底加载：手机上误触一次就多一次请求，而记录页
                 从来不是「越快读完越好」的场景。 -->
            <view v-if="canLoadMore" class="load-more" @click="loadMore">
              <text class="load-more-text">{{ loadMoreLabel }}</text>
            </view>
          </template>
        </view>
      </scroll-view>
    </view>

    <app-dialog-host />
  </view>
</template>

<script>
import AppDialogHost from '../../components/app-dialog-host/app-dialog-host.vue'
import { LONG_TIMEOUT } from '../../lib/client.js'
import { openAppDialog } from '../../lib/dialog.js'
import { pickImageAttachments } from '../../lib/image.js'
import {
  appLogoColor,
  appLogoGlyph,
  buildBody,
  dateRange,
  datetimeDateRange,
  filterItems,
  homeBody,
  initialValues,
  isDateString,
  isTimeString,
  joinDateTime,
  splitDateTime,
  mergeHome,
  newRequestId,
  normalizeHome,
  optionsForField,
  pageSizeOf,
  refreshDelay
} from '../../lib/mini-app.js'
import { init, onAppShow, request, startAppChat, store } from '../../store/index.js'
import { t } from '../../lib/i18n.js'

export default {
  components: { AppDialogHost },
  data() {
    return {
      pluginId: '',
      spec: null,
      enabled: true,
      view: normalizeHome(null),
      loading: false,
      loaded: false,
      error: '',
      formActionId: '',
      values: {},
      // 图片字段的缩略图，按字段 key 记。值与缩略图是同一份 data URL，
      // 但分开存：清除图片时两边要一起清，混在 values 里就只能靠约定。
      imagePreviews: {},
      // 正在选图：连点两下不能弹出两个选择器。
      pickingImage: false,
      formError: '',
      // 列表搜索词。应用声明了 home.search 时它会被发给插件做服务端搜索，
      // 没声明时只能在已经取回的这一页里本地过滤（并在界面上说清楚）。
      keyword: '',
      submitting: false,
      // 正在取下一页：防止连续点「加载更多」把同一段记录拉两遍。
      loadingMore: false,
      // 搜索防抖定时器：边输边发请求会把插件打成一字一次查询。
      searchTimer: null,
      // 已经取回几页：超过一页就不再被自动刷新重置掉（否则翻过的页白翻了）。
      pages: 0,
      // 已经展开详情的行，按 item.id 记（没有 id 的退回标题+序号）：
      // 自动刷新与翻页会整体重绘，靠索引记的话刚点开的行会跑到别的记录上。
      openRows: [],
      // 行级动作可以给一句更具体的确认语（「删除张三这条登记？」），
      // 有它就覆盖动作自己的那句。
      formConfirm: '',
      // 一个表单从打开到提交成功共用同一个幂等键：超时后重点一次不会重复记账。
      requestId: '',
      renderError: '',
      seq: 0,
      // 自动刷新定时器：只由 app.json 的 refreshSeconds 决定，没写就不跑。
      timer: null,
      // 下拉刷新的转圈：必须绑定到 scroll-view 的 refresher-triggered，
      // 否则手指松开后自带的加载圈会一直转着不回去。
      refreshing: false,
      // 正在准备改造会话：按钮显示「启动中…」，同时挡住连点。
      pilotBusy: false
    }
  },
  computed: {
    store() {
      return store
    },
    title() {
      return this.spec?.title || t('应用')
    },
    logoGlyph() {
      return appLogoGlyph(this.spec)
    },
    logoStyle() {
      if (this.spec?.iconData) return { background: 'transparent' }
      const color = appLogoColor(this.pluginId)
      return { background: `${color}1f`, color }
    },
    subtitle() {
      if (this.error) return t('读取失败')
      if (this.loading && !this.loaded) return t('正在读取…')
      if (!this.spec) return ''
      return this.spec.description || ''
    },
    summary() {
      return this.view.summary
    },
    items() {
      return this.view.items
    },
    visibleItems() {
      // 服务端搜索时不再本地二次过滤：插件可能按备注、手机号这类界面上看不到的
      // 字段匹配，再过滤一遍会把插件刚找出来的记录又吐掉。
      return this.searchable ? this.items : filterItems(this.items, this.keyword)
    },
    /** app.json 声明了 home.search：搜索词交给插件，能搜到全部记录。 */
    searchable() {
      return this.spec?.home?.search === true
    },
    /** 插件说还有下一页，且不在加载中，才画「加载更多」。 */
    canLoadMore() {
      return this.view.more === true && !this.loadingMore && !this.loading
    },
    /** 「加载更多（共 N 条）」里的数字：插件不给 total 就不提总数。 */
    loadMoreLabel() {
      if (this.loadingMore) return t('正在加载…')
      if (this.view.total > 0) return t('加载更多（共 {v1} 条）', { v1: this.view.total })
      return t('加载更多')
    },
    empty() {
      return this.view.empty
    },
    hint() {
      return this.view.hint
    },
    /** 全部动作：底部按钮条只画 scope!=='row'，但行内动作还得从这里找。 */
    allActions() {
      return this.spec?.actions || []
    },
    actions() {
      // scope=row 的动作只能在行内点：它们的记录标识靠行级预填，
      // 摆在页面底部打开只会得到一句「缺少记录标识」。
      return this.allActions.filter((action) => action.scope !== 'row')
    },
    formAction() {
      // 从全量里找：行内动作不在 actions 里，表单却要按它的字段渲染。
      return this.allActions.find((action) => action.id === this.formActionId) || null
    }
  },
  watch: {
    /**
     * 搜索词变化：声明了 home.search 的应用交给插件去搜（防抖 300ms），
     * 没声明的继续本地过滤，行为与以前完全一致。
     */
    keyword(next, previous) {
      if (!this.searchable) return
      // 由 loadHome 自己清空的词不必再发一次请求。
      if (!next && !previous) return
      this.scheduleSearch()
    }
  },
  onLoad(options) {
    try {
      init()
    } catch (error) {
      console.error('[pilot] 应用页初始化失败', error)
    }
    this.pluginId = typeof options?.pluginId === 'string' ? decodeURIComponent(options.pluginId) : ''
    void this.load()
  },
  onShow() {
    onAppShow()
    if (this.loaded && !this.loading) void this.loadHome()
    // 页面回到前台就恢复自动刷新：onHide 时已停，不在后台耗电和耗流量。
    this.startAutoRefresh()
  },
  onHide() {
    this.stopAutoRefresh()
  },
  onUnload() {
    this.stopAutoRefresh()
    if (this.searchTimer) {
      clearTimeout(this.searchTimer)
      this.searchTimer = null
    }
  },
  /** 子组件渲染抛错时不要白屏：把原因写在页面上，并留一个返回。 */
  errorCaptured(error) {
    this.renderError = String(error?.message || error || '未知错误')
    console.error('[pilot] 应用页渲染失败', error)
    return false
  },
  methods: {
    t,
    /**
     * 「Pilot 改造」：应用目录只有电脑端知道，路径与开场白由 `apps.chat` 算好
     * 交回来（与列表页、电脑端卡片共用同一段提示词），这里只负责跳去聊天页。
     */
    async pilotApp() {
      if (this.pilotBusy) return
      if (store.connectionState !== 'connected') {
        uni.showToast({ title: t('电脑连接已断开，请回到会话页重连'), icon: 'none' })
        return
      }
      this.pilotBusy = true
      try {
        await startAppChat(this.pluginId)
        uni.navigateTo({ url: '/pages/chat/index?new=1' })
      } catch (error) {
        // messageOf 已经把「旧版电脑端不认识 apps.chat」翻成人话。
        uni.showToast({ title: this.messageOf(error, t('打开改造会话失败')), icon: 'none' })
      } finally {
        this.pilotBusy = false
      }
    },
    async load() {
      if (!this.pluginId) {
        this.error = t('没有指定打开哪个应用')
        return
      }
      if (store.connectionState !== 'connected') {
        this.error = t('电脑连接已断开，请回到会话页重连后重试。')
        return
      }
      this.loading = true
      this.error = ''
      try {
        const data = await request('apps.get', { pluginId: this.pluginId }, LONG_TIMEOUT)
        this.spec = data?.app || null
        this.enabled = data?.enabled !== false
        if (!this.spec) {
          this.error = t('读不到这个应用的页面定义')
          return
        }
        await this.loadHome()
        this.startAutoRefresh()
      } catch (error) {
        this.error = this.messageOf(error, t('读取应用失败'))
      } finally {
        this.loading = false
      }
    },
    async loadHome(options) {
      const spec = this.spec
      if (!spec) return
      const append = options && options.append === true
      const seq = ++this.seq
      if (!append) this.loading = true
      try {
        const payload = await request(
          'apps.call',
          {
            pluginId: this.pluginId,
            route: spec.home.route,
            method: spec.home.method || 'POST',
            // offset / keyword 只在真用得上时才会被带进去（见 homeBody）。
            body: homeBody(spec.home, {
              offset: append ? this.items.length : 0,
              keyword: this.keyword
            })
          },
          LONG_TIMEOUT
        )
        if (seq !== this.seq) return
        // 已知动作 id 一并传下去：插件写了不存在的动作，按钮不该出现。
        const actionIds = this.actions.map((action) => action.id)
        this.view = append ? mergeHome(this.view, payload, actionIds) : normalizeHome(payload, actionIds)
        this.pages = append ? this.pages + 1 : 1
        // 记录少到搜索框不再显示时，搜索词必须一并清掉：它同时是自动刷新的
        // 开关（见 startAutoRefresh），留着就会把刷新永久挂住。
        // 服务端搜索下的「结果只有 1 条」是正常结果，不能当「没记录」清掉。
        if (!this.searchable && this.keyword && this.view.items.length <= 3) this.keyword = ''
        this.error = ''
        this.loaded = true
      } catch (error) {
        if (seq !== this.seq) return
        this.error = this.messageOf(error, t('读取失败'))
      } finally {
        if (seq === this.seq) {
          this.loading = false
          this.loadingMore = false
        }
      }
    },
    /** 取下一页并接在已取回的后面；失败只提示，已取回的部分不丢。 */
    async loadMore() {
      if (!this.canLoadMore) return
      this.loadingMore = true
      await this.loadHome({ append: true })
    },
    /** 这一行是不是一个分组的开头：分组标题只画在每组第一行前面.
     * 按「与前一条不同」判断而不是去重：搜索/翻页后同一组可能不相邻，
     * 那时重新画一个标题比把记录画到上一组下面更诚实。 */
    isGroupStart(item, index) {
      const group = item && item.group ? item.group : ''
      if (!group) return false
      if (index === 0) return true
      const previous = this.visibleItems[index - 1]
      return !previous || previous.group !== group
    },
    /** 展开状态的键：行内动作用的 id 就是这条记录的稳定标识。 */
    rowKey(item, index) {
      if (item && item.id) return item.id
      return `at:${index}:${item?.title || ''}`
    },
    isRowOpen(item, index) {
      return this.openRows.indexOf(this.rowKey(item, index)) !== -1
    },
    /** 只有带详情的行才响应点击：普通行点了什么也不该发生。 */
    toggleRow(item, index) {
      if (!item || !item.fields || !item.fields.length) return
      const key = this.rowKey(item, index)
      const at = this.openRows.indexOf(key)
      if (at < 0) this.openRows.push(key)
      else this.openRows.splice(at, 1)
    },
    /** 输入停顿后再发搜索：边输边发会把插件打成一字一次查询。 */
    scheduleSearch() {
      if (this.searchTimer) clearTimeout(this.searchTimer)
      this.searchTimer = setTimeout(() => {
        this.searchTimer = null
        void this.loadHome()
      }, 300)
    },
    clearKeyword() {
      this.keyword = ''
      // watch 已经会调 loadHome，但清空这一下要立即生效，不等防抖。
      if (!this.searchable) return
      if (this.searchTimer) {
        clearTimeout(this.searchTimer)
        this.searchTimer = null
      }
      void this.loadHome()
    },
    refresh() {
      if (this.spec) void this.loadHome()
      else void this.load()
    },
    /**
     * 下拉刷新：手机上最自然的「重新读一遍」手势，不用去点上栏那行小字。
     *
     * 与自动刷新同一个前提：表单开着或正在提交时不动列表，否则用户填到一半的
     * 上下文会被换掉；这里不静默放过，而是明说一句，否则下拉没反应像页面卡了。
     */
    async onPullRefresh() {
      if (this.loading || this.submitting || this.formActionId) {
        uni.showToast({ title: t('先完成或关闭表单再刷新'), icon: 'none' })
        this.refreshing = false
        return
      }
      this.refreshing = true
      try {
        if (this.spec) await this.loadHome()
        else await this.load()
      } finally {
        this.refreshing = false
      }
    },
    /**
     * 按 app.json 的 refreshSeconds 定时重拉首页，没写（或 0）就什么也不做。
     *
     * 重复调用不是错误：每次先清旧的再建，避免连点刷新或 onShow 反复触发
     * 堆出一串定时器，那会让请求越打越密。
     */
    startAutoRefresh() {
      this.stopAutoRefresh()
      const delay = refreshDelay(this.spec?.refreshSeconds)
      if (!delay) return
      this.timer = setInterval(() => {
        // 正在提交、表单开着或有搜索词时不要偷偷换掉列表：
        // 用户填到一半被刷掉，比数据晚几秒更糟。
        if (this.loading || this.submitting || this.formActionId || this.keyword) return
        // 已经翻过页：自动刷新会把列表缩回第一页，用户刚看到的位置也没了。
        if (this.pages > 1 || this.loadingMore) return
        void this.loadHome()
      }, delay)
    },
    stopAutoRefresh() {
      if (!this.timer) return
      clearInterval(this.timer)
      this.timer = null
    },
    messageOf(error, fallback) {
      const message = String(error?.message || fallback)
      // 旧版电脑端不认识 apps.*：这是版本落后，不是网络问题。
      return /手机端不支持|not supported/i.test(message)
        ? t('电脑端版本过低，请先在电脑上更新 Pilot')
        : message
    },
    /**
     * 表单里真正画控件的字段：hidden 只用来自带值（行级预填的记录标识），
     * 画出来等于把内部 id 甩给用户。值仍随提交发出（buildBody 认这个类型）。
     */
    visibleFields(action) {
      const fields = Array.isArray(action?.fields) ? action.fields : []
      return fields.filter((field) => field.type !== 'hidden')
    },
    choicesOf(field) {
      return optionsForField(field, this.view.choices)
    },
    /**
     * 手机弹哪种键盘：先按字段类型分档，text 再看 input 修饰。
     * - number 是整数，用 number（digit 键盘带一个用不上还容易误按的小数点）；
     * - money 要小数，用 digit；
     * - 调账、冲正要输负号：多数 ROM 的数字键盘没有负号，只能退回全键盘。
     */
    inputType(field) {
      if (field.type === 'number') return field.signed ? 'text' : 'number'
      if (field.type === 'money') return field.signed ? 'text' : 'digit'
      // uni 的 input 没有 email：邮箱只能给全键盘，由电脑端/插件自己校验。
      const mode = field.type === 'text' ? field.input || 'text' : 'text'
      if (mode === 'tel' || mode === 'idcard' || mode === 'digit') return mode
      return 'text'
    },
    optionLabels(field) {
      return this.choicesOf(field).map((item) => item.label)
    },
    optionIndex(field) {
      const options = this.choicesOf(field)
      const index = options.findIndex((item) => item.value === this.values[field.key])
      return index < 0 ? 0 : index
    },
    labelOf(field) {
      const value = this.values[field.key]
      const found = this.choicesOf(field).find((item) => item.value === value)
      return found ? found.label : ''
    },
    onPick(field, event) {
      const index = Number(event?.detail?.value ?? 0)
      const option = this.choicesOf(field)[index]
      if (!option) return
      // 项目跑 Vue 3，响应式对象是 Proxy，直接赋值即可（勿用 Vue 2 的 $set）。
      this.values[field.key] = option.value
    },
    onPickDate(field, event) {
      const value = String(event?.detail?.value || '')
      // 日期选择器给的就该是合法日历日；万一给空，保留原来的值而不是清成空串。
      if (!isDateString(value)) return
      this.values[field.key] = value
    },
    onPickTime(field, event) {
      const value = String(event?.detail?.value || '')
      // 有的平台在未选过时回空串：保留原值，不要把它清成「没填」。
      if (!isTimeString(value)) return
      this.values[field.key] = value
    },
    datePart(field) {
      return splitDateTime(this.values[field.key]).date
    },
    timePart(field) {
      return splitDateTime(this.values[field.key]).time
    },
    /**
     * 日期时间的两段各改一段：另一半原样保留，拼回一个值。
     * 只选了一半也能存下那一半（joinDateTime 会返回半成品），否则用户点完日期
     * 再点时间之前，日期先被清掉了。
     */
    onPickDateTime(field, event, part) {
      const value = String(event?.detail?.value || '')
      if (!value) return
      const current = splitDateTime(this.values[field.key])
      if (part === 'date') {
        if (!isDateString(value)) return
        this.values[field.key] = joinDateTime(value, current.time)
        return
      }
      if (!isTimeString(value)) return
      this.values[field.key] = joinDateTime(current.date, value)
    },
    /** 选择器区间：插件写了 min/max 才限制，`today` 到这里已成具体日期。 */
    dateStart(field) {
      return this.calendarRange(field).start
    },
    dateEnd(field) {
      return this.calendarRange(field).end
    },
    /**
     * 日历能选到哪天。datetime 的上下界是完整时刻（`2026-01-31 14:30`），
     * 日历只认日期，所以走 datetimeDateRange（与 dateRange 同值，保留它只是
     * 让调用处看得出这是 datetime 分支）。
     */
    calendarRange(field) {
      return field?.type === 'datetime' ? datetimeDateRange(field) : dateRange(field)
    },
    onToggle(field, event) {
      // uni switch 的 detail.value 是布尔；个别平台给字符串，一并认。
      const raw = event?.detail?.value
      this.values[field.key] = raw === true || raw === 'true'
    },
    /**
     * 选一张图：相册和拍照都由 uni.chooseImage 给，压缩交给 lib/image.js
     * （单张 ≤ 120 KB，正好在电脑端一样的上限里）。
     * 取消选择返回空串——保留原来那张，不能因为点了取消就把已选的图清掉。
     */
    async pickImage(field) {
      if (this.pickingImage) return
      this.pickingImage = true
      this.formError = ''
      try {
        // 只取第一张：一个字段就是一张图（报告单第一页），多选的图没法落进一个字段。
        // preview 给 <image>（App 端是本地临时路径），url 是压缩后的 data URL，只用于提交。
        const [item] = await pickImageAttachments(1)
        if (!item?.url) return
        this.values[field.key] = item.url
        this.imagePreviews[field.key] = item.preview || item.url
      } catch (error) {
        this.formError = this.messageOf(error, t('无法读取所选图片，请重试'))
      } finally {
        this.pickingImage = false
      }
    },
    clearImage(field) {
      this.values[field.key] = ''
      delete this.imagePreviews[field.key]
    },
    /** 有图时显示体积（按提交的 data URL 算，用户据此判断有没有压糊）。
     *  体积取自 values 而不是缩略图：缩略图在 App 端是路径，量不出大小。 */
    imageHintOf(field) {
      if (!this.imagePreviews[field?.key]) return field?.hint || t('拍照或从相册选一张')
      const sent = typeof this.values[field?.key] === 'string' ? this.values[field.key].length : 0
      return t('已选，约 {v1} KB', { v1: Math.max(1, Math.round(sent / 1365)) })
    },
    /** 行内动作：把这一行的预填值带进表单，其余流程与普通动作完全一致。 */
    openRowAction(rowAction) {
      const action = this.allActions.find((item) => item.id === rowAction.action)
      if (!action) return
      this.openForm(action, rowAction)
    },
    openForm(action, rowAction) {
      // 从动作条点第二次是收起；从列表行点进来永远重新展开（每次都带不同的预填值）。
      if (this.formActionId === action.id && !rowAction) {
        this.closeForm()
        return
      }
      // 候选（卡、项目）随首页数据刷新，所以每次打开都重新算初始值。
      this.values = initialValues(action.fields, this.view.choices, undefined, rowAction?.values)
      // 上一个表单选的图不能跟着新表单走：同一字段 key 复用会让用户以为已经选好了。
      this.imagePreviews = {}
      this.formConfirm = rowAction?.confirm || ''
      this.formActionId = action.id
      this.formError = ''
      this.requestId = newRequestId()
    },
    closeForm() {
      this.formActionId = ''
      this.imagePreviews = {}
      this.formError = ''
      this.formConfirm = ''
      this.values = {}
      this.requestId = ''
    },
    async submit() {
      const action = this.formAction
      if (!action || this.submitting) return
      const { body, error } = buildBody(action.fields, this.values, this.view.choices)
      if (error) {
        this.formError = error
        return
      }
      if (action.requestId) body.requestId = this.requestId || newRequestId()
      const confirmText = this.formConfirm || action.confirm
      if (confirmText) {
        const ok = await openAppDialog({
          title: action.label,
          message: confirmText,
          confirmText: t('确定')
        })
        if (!ok) return
      }
      this.submitting = true
      this.formError = ''
      try {
        await request(
          'apps.call',
          {
            pluginId: this.pluginId,
            route: action.route,
            method: action.method || 'POST',
            body
          },
          LONG_TIMEOUT
        )
        this.closeForm()
        uni.showToast({ title: t('已完成'), icon: 'none' })
        await this.loadHome()
      } catch (error) {
        // 失败的这一次不改幂等键：用户再点一次时电脑端能认出是同一次操作。
        this.formError = this.messageOf(error, t('提交失败'))
      } finally {
        this.submitting = false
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
      uni.reLaunch({ url: '/pages/apps/index' })
    }
  }
}
</script>

<style>
.page-host {
  min-height: 100vh;
  background: var(--bg);
}
.app-page {
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
  padding: calc(var(--status-bar-height) + 20rpx) 28rpx 0;
  box-sizing: border-box;
}
.app-topbar {
  display: flex;
  align-items: center;
  gap: 10rpx;
  padding: 4rpx 2rpx 18rpx;
  flex-shrink: 0;
}
.app-back {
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
.app-titles {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
/* 顶栏 logo：与列表卡片的方块同尺寸，看起来是同一个应用。 */
.app-logo {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 62rpx;
  height: 62rpx;
  border-radius: 16rpx;
  overflow: hidden;
  flex-shrink: 0;
}
.app-logo-img {
  width: 62rpx;
  height: 62rpx;
}
.app-logo-text {
  font-size: calc(34rpx * var(--font-scale));
  line-height: 1;
  font-weight: 600;
}
.app-title {
  color: var(--text-strong);
  font-size: calc(34rpx * var(--font-scale));
  font-weight: 650;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.app-subtitle {
  color: var(--muted);
  font-size: calc(23rpx * var(--font-scale));
  margin-top: 6rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.app-refresh {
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
.app-refresh:active {
  background: var(--hover-strong);
}
/* 顶栏「Pilot 改造」：与列表卡片同一个按钮，用主题色渐变更醒目。 */
.app-pilot {
  height: var(--btn-h-sm);
  padding: 0 var(--btn-pad-sm);
  border-radius: var(--btn-radius-pill);
  background: var(--accent-gradient);
  color: var(--accent-ink);
  font-size: var(--btn-font-sm);
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-shadow: 0 4rpx 12rpx var(--accent-glow);
}
.app-pilot:active {
  opacity: 0.82;
}
.app-pilot.is-busy {
  opacity: 0.55;
}
.app-scroll {
  flex: 1;
  min-height: 0;
}
.app-body {
  padding-bottom: 60rpx;
}
.app-banner {
  padding: 18rpx 22rpx;
  margin-bottom: 20rpx;
  border-radius: 16rpx;
  background: var(--pause-soft);
  color: var(--pause);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.5;
}
.summary-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
  margin-bottom: 22rpx;
}
.summary-cell {
  flex: 1 1 44%;
  min-width: 44%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  padding: 22rpx 24rpx;
  border-radius: var(--card-radius-sm);
  background: var(--surface);
  box-shadow: var(--card-shadow);
}
.summary-label {
  color: var(--muted);
  font-size: calc(22rpx * var(--font-scale));
}
.summary-value {
  color: var(--text-strong);
  font-size: calc(32rpx * var(--font-scale));
  font-weight: 650;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 汇总卡也按 tone 上色：不染的话「这个月亏了」和「进账」长得一模一样，
   而插件只能靠这个字段表达好坏。与电脑端宿主页的 .metric-value 同色。 */
.summary-value.in {
  color: var(--ok);
}
.summary-value.out {
  color: var(--stop);
}
.summary-value.adjust {
  color: var(--pause);
}
.action-row {
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;
  margin-bottom: 22rpx;
}
.action-btn {
  padding: 0 var(--btn-pad-md);
  height: var(--btn-h-md);
  border-radius: var(--btn-radius-pill);
  background: var(--surface);
  color: var(--accent-soft);
  font-size: var(--btn-font-md);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: var(--control-shadow);
}
.action-btn.active {
  background: var(--accent-wash);
  color: var(--text-strong);
}
.action-btn:active {
  background: var(--hover-strong);
}
.form-card {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
  padding: var(--card-pad);
  margin-bottom: 22rpx;
  border-radius: var(--card-radius);
  background: var(--surface);
  box-shadow: var(--card-shadow);
}
.form-head {
  display: flex;
  align-items: center;
  gap: 12rpx;
}
.form-title {
  flex: 1;
  min-width: 0;
  color: var(--text-strong);
  font-size: calc(28rpx * var(--font-scale));
  font-weight: 600;
}
.form-close {
  width: 48rpx;
  height: 48rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--muted);
  font-size: calc(34rpx * var(--font-scale));
}
.field {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}
.field-label {
  color: var(--muted);
  font-size: calc(23rpx * var(--font-scale));
}
.field-required {
  color: var(--danger);
}
.field-input {
  box-sizing: border-box;
  width: 100%;
  min-height: var(--btn-h-md);
  padding: 0 20rpx;
  border-radius: var(--btn-radius);
  background: var(--input-bg);
  color: var(--text-strong);
  font-size: calc(26rpx * var(--font-scale));
  box-shadow: var(--input-shadow);
}
.field-textarea {
  min-height: 140rpx;
  padding: 18rpx 20rpx;
  line-height: 1.5;
}
.field-picker {
  display: flex;
  align-items: center;
  gap: 10rpx;
}
/* 日期与时刻并排：一整天都选不完整时它们是一对，换行会让人以为只填了一个。 */
.field-datetime {
  display: flex;
  align-items: center;
  gap: 12rpx;
}
.field-datetime > uni-picker {
  flex: 1;
  min-width: 0;
}
.field-value {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-strong);
  line-height: var(--btn-h-md);
}
.field-placeholder {
  flex: 1;
  min-width: 0;
  color: var(--dim);
}
.field-caret {
  color: var(--dim);
  font-size: calc(22rpx * var(--font-scale));
}
/* 开关沿用系统尺寸（比按钮矮一截），靠左对齐才不会在竖直表单里显得悬空。 */
.field-switch {
  align-self: flex-start;
  transform: scale(0.9);
  transform-origin: left center;
}
/* 图片字段：缩略图 + 选图按钮。缩略图给出真实比例，用户能当场判断报告单
   有没有拍糊、要不要重拍，比一句「已选择」有用。 */
.field-image {
  display: flex;
  align-items: center;
  gap: 16rpx;
}
.image-thumb-wrap {
  position: relative;
  flex: none;
}
.image-thumb {
  width: 132rpx;
  height: 132rpx;
  border-radius: var(--btn-radius);
  background: var(--input-bg);
}
.image-clear {
  position: absolute;
  top: -8rpx;
  right: -8rpx;
  width: 40rpx;
  height: 40rpx;
  line-height: 38rpx;
  text-align: center;
  border-radius: 50%;
  background: var(--danger);
  color: #fff;
  font-size: calc(24rpx * var(--font-scale));
}
.image-pick {
  flex: 1;
  min-width: 0;
  box-sizing: border-box;
  min-height: var(--btn-h-md);
  padding: 12rpx 20rpx;
  border-radius: var(--btn-radius);
  background: var(--input-bg);
  box-shadow: var(--input-shadow);
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4rpx;
}
.image-pick-text {
  color: var(--text-strong);
  font-size: calc(26rpx * var(--font-scale));
}
.image-pick-hint {
  color: var(--dim);
  font-size: calc(22rpx * var(--font-scale));
  line-height: 1.4;
}
.form-error {
  color: var(--danger);
  font-size: calc(23rpx * var(--font-scale));
  line-height: 1.5;
}
.form-submit {
  height: var(--btn-h-md);
  border-radius: var(--btn-radius);
  background: var(--accent-gradient);
  color: var(--accent-ink);
  font-size: var(--btn-font-md);
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
}
.form-submit.busy {
  opacity: 0.6;
}
.list {
  display: flex;
  flex-direction: column;
  gap: 2rpx;
  border-radius: var(--card-radius);
  background: var(--surface);
  box-shadow: var(--card-shadow);
  overflow: hidden;
}
.row-group {
  width: 100%;
  color: var(--muted);
  font-size: calc(22rpx * var(--font-scale));
  font-weight: 600;
  letter-spacing: 1rpx;
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16rpx;
  padding: 22rpx 24rpx;
}
/* 能展开的行按下去要给回声，否则用户不知道点得到。 */
.row.expandable:active {
  opacity: 0.75;
}
.row-caret {
  color: var(--muted);
  font-size: calc(20rpx * var(--font-scale));
  flex-shrink: 0;
}
/* 展开区占满整行：左边缩进对齐标题，右边不缩，长文本才能用完宽度。 */
.row-detail {
  flex: 0 0 100%;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  margin-top: 6rpx;
  padding-top: 14rpx;
  border-top: 1rpx dashed var(--line);
}
.detail-line {
  display: flex;
  gap: 16rpx;
  align-items: flex-start;
}
.detail-label {
  flex: 0 0 120rpx;
  color: var(--muted);
  font-size: calc(22rpx * var(--font-scale));
}
.detail-value {
  flex: 1;
  min-width: 0;
  color: var(--text);
  font-size: calc(23rpx * var(--font-scale));
  word-break: break-all;
}
.row + .row {
  border-top: 1rpx solid var(--line);
}
.row-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}
.row-title {
  color: var(--text);
  font-size: calc(26rpx * var(--font-scale));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.row-sub {
  color: var(--muted);
  font-size: calc(22rpx * var(--font-scale));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.row-amount {
  color: var(--text-strong);
  font-size: calc(26rpx * var(--font-scale));
  font-weight: 600;
  flex-shrink: 0;
}
.row-amount.in {
  color: var(--ok);
}
.row-amount.out {
  color: var(--stop);
}
.row-amount.adjust {
  color: var(--pause);
}
/* 行内动作竖排：一行的宽度留给标题，两个动作也不挤成一行。 */
.row-actions {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  flex-shrink: 0;
}
.row-action {
  color: var(--accent);
  font-size: calc(23rpx * var(--font-scale));
  line-height: 1.2;
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  border: 1rpx solid var(--accent);
  text-align: center;
}
.row-action:active {
  opacity: 0.6;
}
/* 搜索框：与输入框同一套外观，只多一个右侧清空按钮。 */
.search {
  position: relative;
  display: flex;
  align-items: center;
  margin-bottom: 16rpx;
}
.search-input {
  box-sizing: border-box;
  width: 100%;
  min-height: var(--btn-h-sm);
  padding: 0 64rpx 0 20rpx;
  border-radius: var(--btn-radius);
  background: var(--input-bg);
  color: var(--text-strong);
  font-size: calc(25rpx * var(--font-scale));
  box-shadow: var(--input-shadow);
}
.search-clear {
  position: absolute;
  right: 20rpx;
  color: var(--muted);
  font-size: calc(30rpx * var(--font-scale));
  line-height: 1;
  padding: 10rpx;
}
.app-empty {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
  padding: 80rpx 20rpx;
  align-items: center;
  text-align: center;
}
.app-empty-title {
  color: var(--text);
  font-size: calc(28rpx * var(--font-scale));
  font-weight: 600;
}
.app-empty-hint {
  color: var(--muted);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.6;
}
.page-error {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
  padding: calc(var(--status-bar-height) + 120rpx) 40rpx 40rpx;
}
.page-error-title {
  color: var(--text);
  font-size: calc(30rpx * var(--font-scale));
  font-weight: 600;
}
.page-error-hint {
  color: var(--danger, #ff6b6b);
  font-size: calc(24rpx * var(--font-scale));
  line-height: 1.5;
  word-break: break-all;
}
.page-error-back {
  margin-top: 20rpx;
  align-self: flex-start;
  padding: 14rpx 34rpx;
  border-radius: 999rpx;
  background: var(--accent-soft);
  color: var(--text);
  font-size: calc(26rpx * var(--font-scale));
}
</style>
