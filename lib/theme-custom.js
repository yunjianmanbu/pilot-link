/**
 * 自定义主题：把 App.vue 里那套配色变量开放成用户可改的颜色。
 *
 * 手机端的配色全部来自 `page, :root` 与 `.theme-light` 两个块里的 CSS 变量
 * （App.vue 里 55 个颜色 token）。自定义主题不再新增一套硬编码调色板，而是
 * 让用户直接改其中真正决定观感的那十来项，其余靠色值运算派生出来：
 *
 *   用户能改：页面底色 / 卡片 / 次级块 / 深色块 / 输入框 / 正文 / 次要文字 /
 *             弱化文字 / 主色 / 主色上的文字 / 成功 / 警告 / 危险 / 会话 / 文件 / 审阅
 *   自动派生：悬停叠色、分隔线、主色的 wash/line/glow、主色渐变、状态色的
 *             半透明底与该色的强调线、浮层与阴影（按底色明暗取深/浅两套）
 *
 * 没被用户改过的项也跟底色走：底色改浅时，缺省的正文、主色、卡片会换成
 * App.vue `.theme-light` 那一套，否则「把底色改成浅灰」会得到白底白字。
 * 用户显式改过的项永远以他选的为准，不会被底色翻转覆盖。
 *
 * 覆盖方式：生成一条 `.page { --x: ... !important }` 规则注入 <head>。页面根
 * 节点的 class 里可能还挂着 `.theme-light` / `.accent-*` / `.contrast-*`，
 * 它们都是普通声明（没有 !important），所以注入的规则一定胜出；App 端与 H5
 * 都是 webview 渲染，document 可用，不需要给二十个页面分别加 :style。
 *
 * 这里只做纯计算，不碰 uni API，便于 Node 测试直接跑。
 */

/** 允许的色值写法：#abc / #aabbcc / 不带 #；其余一律视为无效。 */
const HEX_PATTERN = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i

/** 归一化成 `#rrggbb`；无效输入返回空串，调用方据此保留原值。 */
export function normalizeHex(value) {
  const match = HEX_PATTERN.exec(String(value == null ? '' : value).trim())
  if (!match) return ''
  const body =
    match[1].length === 3
      ? match[1]
          .split('')
          .map((char) => char + char)
          .join('')
      : match[1]
  return `#${body.toLowerCase()}`
}

export function hexToRgb(hex) {
  const normalized = normalizeHex(hex)
  if (!normalized) return null
  return [1, 3, 5].map((index) => parseInt(normalized.slice(index, index + 2), 16))
}

/** `#rrggbb` + 透明度 → `rgba(r, g, b, a)`；色值无效时退回透明。 */
export function rgba(hex, alpha) {
  const rgb = hexToRgb(hex)
  if (!rgb) return 'rgba(0, 0, 0, 0)'
  return `rgba(${rgb.join(', ')}, ${alpha})`
}

/** 把 a 向 b 混合 weight（0 = 全 a，1 = 全 b）。 */
export function mix(a, b, weight) {
  const from = hexToRgb(a)
  const to = hexToRgb(b)
  if (!from || !to) return normalizeHex(a) || '#000000'
  const ratio = Math.max(0, Math.min(1, Number(weight) || 0))
  const channels = from.map((value, index) =>
    Math.round(value + (to[index] - value) * ratio)
      .toString(16)
      .padStart(2, '0')
  )
  return `#${channels.join('')}`
}

/** 相对亮度（WCAG），用来判断这套底色算深色还是浅色。 */
export function relativeLuminance(hex) {
  const rgb = hexToRgb(hex)
  if (!rgb) return 0
  return rgb
    .map((value) => value / 255)
    .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
}

/** RGB → [h(0-360), s(0-1), l(0-1)]。 */
export function rgbToHsl(rgb) {
  if (!rgb) return [0, 0, 0]
  const [r, g, b] = rgb.map((value) => value / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const delta = max - min
  if (!delta) return [0, 0, l]
  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min)
  let h
  if (max === r) h = ((g - b) / delta + (g < b ? 6 : 0)) * 60
  else if (max === g) h = ((b - r) / delta + 2) * 60
  else h = ((r - g) / delta + 4) * 60
  return [h, s, l]
}

/** [h, s, l] → #rrggbb。 */
export function hslToHex(h, s, l) {
  const saturation = Math.max(0, Math.min(1, s))
  const lightness = Math.max(0, Math.min(1, l))
  const channel = (n) => {
    const k = (n + h / 30) % 12
    const a = saturation * Math.min(lightness, 1 - lightness)
    const value = lightness - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)))
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, '0')
  }
  return `#${channel(0)}${channel(8)}${channel(4)}`
}

/** 调整饱和度（factor < 1 去彩，> 1 增彩）；无彩色保持原样。 */
export function saturateHex(hex, factor) {
  const normalized = normalizeHex(hex)
  if (!normalized) return hex
  const [h, s, l] = rgbToHsl(hexToRgb(normalized))
  if (!s) return normalized
  return hslToHex(h, Math.min(1, s * factor), l)
}

/**
 * 对比度档位对叠色上限的影响。
 *
 * 自定义配色用一条 !important 规则盖掉全部变量，`.contrast-*` 那些类因此
 * 再也不生效；不在这里接上，「对比度」就成了自定义配色下点了没反应的开关。
 */
const CONTRAST_ALPHA = {
  low: { hover: 0.04, hoverStrong: 0.07, line: 0.06, lineStrong: 0.12 },
  standard: { hover: 0.06, hoverStrong: 0.1, line: 0.1, lineStrong: 0.2 },
  high: { hover: 0.1, hoverStrong: 0.16, line: 0.2, lineStrong: 0.34 }
}

/** 饱和度档位对彩色的缩放倍数。 */
const SATURATION_FACTOR = { low: 0.45, standard: 1, high: 1.35 }

/** 底色偏深 → 叠色用白色，偏浅 → 用黑色。 */
export function isDarkHex(hex) {
  return relativeLuminance(hex) < 0.45
}

/**
 * 自定义配色的深色基准：与 App.vue 深色主题（graphite）完全一致。
 * 用户只改其中几项，其余保持这套基准，所以第一次点「自定义」看起来就是
 * 原来的黑白主题，改哪一项就变哪一项。
 */
export const CUSTOM_DEFAULT_COLORS = Object.freeze({
  page: '#000000',
  surface: '#1a1a1a',
  elevated: '#121212',
  surface2: '#242424',
  surface3: '#2f2f2f',
  input: '#080808',
  text: '#ffffff',
  muted: '#c0c0c0',
  dim: '#adadad',
  accent: '#ffffff',
  accentInk: '#000000',
  ok: '#98b79e',
  warn: '#c9ab7c',
  danger: '#c9928d',
  knowledge: '#a7c3c4',
  file: '#8fa8c0',
  review: '#b0a5c0'
})

/**
 * 浅色基准：与 App.vue `.theme-light` 的颜色变量一致。
 *
 * 只在「用户把页面底色改成浅色、又没有单独指定这一项」时生效：底色一翻，
 * 正文/主色/卡片跟着翻，用户不用再逐项把十七个色值改一遍。
 */
export const CUSTOM_LIGHT_COLORS = Object.freeze({
  page: '#f2f2f2',
  surface: '#ffffff',
  elevated: '#ffffff',
  surface2: '#f5f5f5',
  surface3: '#ebebeb',
  input: '#f7f7f7',
  text: '#000000',
  muted: '#5a5a5a',
  dim: '#686868',
  accent: '#000000',
  accentInk: '#ffffff',
  ok: '#4f7257',
  warn: '#8a6a35',
  danger: '#a15a55',
  knowledge: '#4d7474',
  file: '#4f6b85',
  review: '#6f6382'
})

const GRAY_SWATCHES = ['#ffffff', '#f2f2f2', '#dddddd', '#c0c0c0', '#8a8a8a', '#4a4a4a', '#242424', '#000000']

/**
 * 可自定义的字段。`tokens` 是该字段同时决定的变量名：改「卡片」等于同时改
 * `--surface` 和 `--bg-elevated`，两者在 App.vue 里本来就是同一个色值。
 */
export const CUSTOM_FIELDS = [
  {
    key: 'page',
    group: 'surface',
    label: '页面底色',
    tokens: ['--page', '--bg'],
    swatches: ['#000000', '#0b0b0d', '#121214', '#1b1b1f', '#0e1414', '#141018', '#f2f2f2', '#ffffff']
  },
  {
    key: 'surface',
    group: 'surface',
    label: '卡片',
    tokens: ['--surface'],
    swatches: ['#121212', '#1a1a1a', '#202020', '#262626', '#2d2a26', '#1a1d20', '#ffffff', '#f5f5f5']
  },
  {
    key: 'elevated',
    group: 'surface',
    label: '浮层卡片',
    tokens: ['--bg-elevated'],
    swatches: ['#000000', '#0a0a0a', '#121212', '#1a1a1a', '#242424', '#ffffff', '#f7f7f7', '#efefef']
  },
  {
    key: 'surface2',
    group: 'surface',
    label: '次级块',
    tokens: ['--surface-2', '--bg-soft'],
    swatches: ['#1a1a1a', '#242424', '#2a2a2a', '#303030', '#332f2b', '#202427', '#f5f5f5', '#ebebeb']
  },
  {
    key: 'surface3',
    group: 'surface',
    label: '内层块',
    tokens: ['--surface-3'],
    swatches: ['#242424', '#2f2f2f', '#363636', '#3d3d3d', '#403a33', '#2a3033', '#ebebeb', '#e0e0e0']
  },
  {
    key: 'input',
    group: 'surface',
    label: '输入框',
    tokens: ['--input-bg'],
    swatches: ['#000000', '#080808', '#101010', '#1a1a1a', '#242424', '#f7f7f7', '#ffffff', '#efefef']
  },
  {
    key: 'text',
    group: 'text',
    label: '正文',
    tokens: ['--text', '--text-strong'],
    swatches: GRAY_SWATCHES
  },
  {
    key: 'muted',
    group: 'text',
    label: '次要文字',
    tokens: ['--muted'],
    swatches: ['#ffffff', '#d9d9d9', '#c0c0c0', '#adadad', '#8a8a8a', '#666666', '#4a4a4a', '#000000']
  },
  {
    key: 'dim',
    group: 'text',
    label: '弱化文字',
    tokens: ['--dim'],
    swatches: ['#e0e0e0', '#c7c7c7', '#adadad', '#9a9a9a', '#848484', '#686868', '#555555', '#333333']
  },
  {
    key: 'accent',
    group: 'accent',
    label: '主色',
    tokens: ['--accent', '--accent-soft'],
    swatches: [
      '#ffffff',
      '#000000',
      '#317754',
      '#344d93',
      '#8f5932',
      '#206788',
      '#597529',
      '#76469b',
      '#9f3c53',
      '#b2570f',
      '#2c7671',
      '#d97757'
    ]
  },
  {
    key: 'accentInk',
    group: 'accent',
    label: '主色上的文字',
    tokens: ['--accent-ink'],
    swatches: ['#000000', '#ffffff', '#111111', '#f5f5f5']
  },
  {
    key: 'ok',
    group: 'status',
    label: '成功',
    tokens: ['--ok', '--resume'],
    swatches: ['#98b79e', '#4f7257', '#6fae7f', '#3f9c5a', '#2f7d4a', '#98b7a8', '#7fb08c', '#c8dccd']
  },
  {
    key: 'warn',
    group: 'status',
    label: '警告',
    tokens: ['--warn', '--pause'],
    swatches: ['#c9ab7c', '#8a6a35', '#e4b161', '#c08a2e', '#a8741f', '#d9b070', '#bca889', '#f0d9a8']
  },
  {
    key: 'danger',
    group: 'status',
    label: '危险',
    tokens: ['--danger', '--stop'],
    swatches: ['#c9928d', '#a15a55', '#de8178', '#c2493c', '#9c3a30', '#bf9b98', '#e0766b', '#f2b8b0']
  },
  {
    key: 'knowledge',
    group: 'status',
    label: '会话记录',
    tokens: ['--knowledge'],
    swatches: ['#a7c3c4', '#4d7474', '#9dccce', '#3f8f92', '#2f7073', '#acbebf', '#7fb3b5', '#cfe4e5']
  },
  {
    key: 'file',
    group: 'status',
    label: '文件',
    tokens: ['--file'],
    swatches: ['#8fa8c0', '#4f6b85', '#7ea8d1', '#3f7fb0', '#2f6390', '#98a8b7', '#7c9dc4', '#c3d8ee']
  },
  {
    key: 'review',
    group: 'status',
    label: '审阅',
    tokens: ['--review'],
    swatches: ['#b0a5c0', '#6f6382', '#a78bd6', '#7d5fb0', '#614590', '#b3a4c0', '#9b86c9', '#d7cbe8']
  }
]

/** 设置页里的分组顺序与标题。 */
export const CUSTOM_GROUPS = [
  { id: 'surface', label: '背景与层次' },
  { id: 'text', label: '文字' },
  { id: 'accent', label: '主色' },
  { id: 'status', label: '状态色' }
]

/**
 * 补全缺省项，并把无效色值换回基准值。
 *
 * 基准按「页面底色偏深还是偏浅」选：深底用深色基准，浅底用浅色基准。
 * 页面底色自己不许被这套规则改写——用户填的就是用户填的。
 */
export function withDefaults(colors) {
  const source = colors && typeof colors === 'object' ? colors : {}
  const page = normalizeHex(source.page) || CUSTOM_DEFAULT_COLORS.page
  const base = isDarkHex(page) ? CUSTOM_DEFAULT_COLORS : CUSTOM_LIGHT_COLORS
  const merged = {}
  for (const [key, fallback] of Object.entries(base)) {
    merged[key] = normalizeHex(source[key]) || fallback
  }
  merged.page = page
  return merged
}

/**
 * 由用户选的颜色算出完整的颜色 token 表。
 *
 * 深色/浅色的判断只看页面底色：底色偏深就按深色那一套叠白、压阴影；偏浅
 * 就反过来。这样用户把底色改成浅色时，悬停、分隔线、阴影会自动跟着翻，
 * 不需要再单独提供一个「深色/浅色」开关。
 *
 * 第二参数接上「对比度 / 饱和度」两档：注入的 .page 规则带 !important，会把
 * `.contrast-*` / `.saturation-*` 全部盖掉，所以这两档必须在这里参与计算，
 * 否则用户选了「高对比度」会发现屏幕上一点变化都没有。缺省（不传）时为标准档。
 */
export function customTokens(colors, options) {
  const palette = withDefaults(colors)
  const settings = options && typeof options === 'object' ? options : {}
  const contrast = CONTRAST_ALPHA[settings.contrast] ? settings.contrast : 'standard'
  const saturation = SATURATION_FACTOR[settings.saturation] ? settings.saturation : 'standard'
  const alpha = CONTRAST_ALPHA[contrast]
  const saturationFactor = SATURATION_FACTOR[saturation]
  // 饱和度只动彩色（主色与状态色）；正文、底色是中性的，不参与。
  const tint = (hex) => (saturationFactor === 1 ? hex : saturateHex(hex, saturationFactor))
  const dark = isDarkHex(palette.page)
  // overlay：叠在页面上的那一层（悬停、分隔线）；shade：主色渐变的暗部。
  const overlay = dark ? '#ffffff' : '#000000'
  const shade = dark ? '#000000' : '#ffffff'
  const surfaceFloat = dark ? mix(palette.surface, '#ffffff', 0.07) : palette.surface
  const accent = tint(palette.accent)
  // 高对比度时把文字向底色反面推（更亮/更黑），低对比度时向底色推（更柔）。
  // 推的只是方向，用户选的具体色值仍是基准，不会被改得认不出来。
  const pushText = (hex, weight) =>
    !weight ? hex : mix(hex, weight > 0 === dark ? '#ffffff' : '#000000', Math.abs(weight))
  const toneWeight = contrast === 'high' ? 0.4 : contrast === 'low' ? -0.3 : 0
  const text = pushText(palette.text, toneWeight)
  const muted = pushText(palette.muted, toneWeight)
  const dim = pushText(palette.dim, toneWeight)
  const ok = tint(palette.ok)
  const warn = tint(palette.warn)
  const danger = tint(palette.danger)
  const knowledge = tint(palette.knowledge)
  const file = tint(palette.file)
  const review = tint(palette.review)
  return {
    '--bg': palette.page,
    '--bg-2': mix(palette.page, overlay, dark ? 0.04 : 0.02),
    '--page': palette.page,
    '--bg-elevated': palette.elevated,
    '--surface': palette.surface,
    '--surface-float': surfaceFloat,
    '--surface-sheen': dark ? rgba('#ffffff', 0.045) : rgba('#ffffff', 0),
    '--float-shadow': dark ? '0 24rpx 60rpx rgba(0, 0, 0, 0.6)' : '0 22rpx 54rpx rgba(0, 0, 0, 0.14)',
    '--hover': rgba(overlay, alpha.hover),
    '--hover-strong': rgba(overlay, dark ? alpha.hoverStrong : alpha.hoverStrong * 0.85),
    '--bg-soft': palette.surface2,
    '--surface-2': palette.surface2,
    '--surface-3': palette.surface3,
    '--border': 'transparent',
    '--border-soft': 'transparent',
    '--line': rgba(overlay, alpha.line),
    '--line-strong': rgba(overlay, alpha.lineStrong),
    '--text': text,
    '--text-strong': text,
    '--muted': muted,
    '--dim': dim,
    '--accent': accent,
    '--accent-soft': accent,
    '--accent-ink': palette.accentInk,
    '--accent-ink-wash': rgba(palette.accentInk, 0.12),
    '--accent-wash-strong': rgba(accent, 0.65),
    '--accent-wash': rgba(accent, 0.14),
    '--accent-wash-soft': rgba(accent, 0.08),
    '--accent-line': rgba(accent, 0.45),
    '--accent-line-soft': rgba(accent, 0.28),
    '--accent-glow': rgba(accent, 0.26),
    '--ok': ok,
    '--ok-soft': mix(ok, overlay, 0.35),
    '--warn': warn,
    '--danger': danger,
    '--knowledge': knowledge,
    '--knowledge-soft': rgba(knowledge, 0.14),
    '--file': file,
    '--file-soft': rgba(file, 0.14),
    '--pause': warn,
    '--pause-soft': rgba(warn, 0.14),
    '--pause-line': rgba(warn, 0.32),
    '--stop': danger,
    '--stop-soft': rgba(danger, 0.14),
    '--stop-line': rgba(danger, 0.32),
    '--resume': ok,
    '--resume-soft': rgba(ok, 0.14),
    '--review': review,
    '--review-soft': rgba(review, 0.14),
    '--input-bg': palette.input,
    '--overlay': dark ? 'rgba(0, 0, 0, 0.72)' : 'rgba(0, 0, 0, 0.3)',
    '--shadow': dark ? '0 20rpx 50rpx rgba(0, 0, 0, 0.55)' : '0 20rpx 50rpx rgba(0, 0, 0, 0.14)',
    '--card-shadow': dark
      ? '0 0 0 2rpx rgba(255, 255, 255, 0.16), inset 0 2rpx 0 rgba(255, 255, 255, 0.06), 0 0 18rpx rgba(255, 255, 255, 0.07), 0 12rpx 32rpx rgba(0, 0, 0, 0.55)'
      : '0 2rpx 8rpx rgba(0, 0, 0, 0.04), 0 0 18rpx rgba(0, 0, 0, 0.06), 0 12rpx 30rpx rgba(0, 0, 0, 0.07)',
    '--control-shadow': dark ? '0 6rpx 18rpx rgba(0, 0, 0, 0.28)' : '0 4rpx 16rpx rgba(0, 0, 0, 0.05)',
    '--input-shadow': dark ? '0 4rpx 14rpx rgba(0, 0, 0, 0.3)' : '0 4rpx 16rpx rgba(0, 0, 0, 0.05)',
    '--accent-gradient': `linear-gradient(135deg, ${accent}, ${mix(accent, shade, 0.26)})`
  }
}

/**
 * 页面根节点的类名。
 *
 * 注入规则必须落在每一页的根节点上才能生效，而 uni-app 各页并不都用 `.page`：
 * 进化页是 `.evolution-page`、启动页是 `.launch`、任务/工具类页是 `.page-host`、
 * 网页预览是 `.preview-host`。少写一个，那个页面就会在自定义配色下回落到
 * 预设配色（用户会以为「自定义只在设置页生效」）。
 */
export const PAGE_ROOT_SELECTORS = ['.page', '.page-host', '.preview-host', '.evolution-page', '.launch']

/**
 * 注入用的样式文本。
 *
 * 用页面根类而不是 `:root`：变量必须落在页面根节点上才能压过同一节点上的
 * `.theme-light` / `.accent-*` / `.contrast-*`（它们也是定义在这个节点上的，
 * 只是没有 !important）。写成 `:root` 会被这些类覆盖掉。
 */
export function customCss(colors, options) {
  const tokens = customTokens(colors, options)
  const body = Object.entries(tokens)
    .map(([token, value]) => `${token}: ${value} !important;`)
    .join('')
  // 一条规则同时命中所有页面根节点：页面切换时只换根节点的类，变量不必重新注入。
  return `${PAGE_ROOT_SELECTORS.join(',')}{${body}}`
}

/** 页面画布色，用于 H5 画布兜底与系统栏。 */
export function customPageColor(colors) {
  return withDefaults(colors).page
}

/** 自定义配色当前算深色还是浅色（决定状态栏图标明暗）。 */
export function customIsDark(colors) {
  return isDarkHex(withDefaults(colors).page)
}

/** 某个字段颜色 token 对应的全部变量名（设置页不需要，测试与调试用）。 */
export function tokensOfField(key) {
  const field = CUSTOM_FIELDS.find((item) => item.key === key)
  return field ? field.tokens.slice() : []
}
