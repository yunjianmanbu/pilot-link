import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import {
  CUSTOM_DEFAULT_COLORS,
  CUSTOM_FIELDS,
  CUSTOM_GROUPS,
  CUSTOM_LIGHT_COLORS,
  PAGE_ROOT_SELECTORS,
  customCss,
  customIsDark,
  customPageColor,
  customTokens,
  isDarkHex,
  mix,
  normalizeHex,
  relativeLuminance,
  rgba,
  withDefaults
} from '../lib/theme-custom.js'

/**
 * 自定义主题的核心约束：用户能改的那十几项颜色必须撑起 App.vue 里的**全部**
 * 颜色变量。少覆盖一个 token，用户改完底色就会发现某块区域还是预设的颜色
 * （最典型是卡片和悬停层），而这种漏改在人工点选时很难发现。所以这里直接
 * 从 App.vue 抠出变量清单逐项比对，而不是维护一份手写名单。
 */
const here = dirname(fileURLToPath(import.meta.url))
const APP_VUE = readFileSync(join(here, '..', 'App.vue'), 'utf8')
const STORE = readFileSync(join(here, '..', 'store', 'index.js'), 'utf8')
const SETTINGS = readFileSync(join(here, '..', 'pages', 'settings', 'index.vue'), 'utf8')
const NAV_BAR = readFileSync(join(here, '..', 'lib', 'nav-bar.js'), 'utf8')
const LOCALE = readFileSync(join(here, '..', 'lib', 'locale-en.js'), 'utf8')

/** 取某个选择器后面那一对花括号里的声明块。 */
function ruleBlock(source, selector) {
  const start = source.indexOf(selector)
  assert.ok(start >= 0, `App.vue 里找不到 ${selector}`)
  const open = source.indexOf('{', start)
  let depth = 0
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1
    else if (source[index] === '}') {
      depth -= 1
      if (depth === 0) return source.slice(open + 1, index)
    }
  }
  throw new Error(`${selector} 的样式块没有闭合`)
}

/** 尺寸/圆角/字号类变量不是颜色，自定义配色不接管它们。 */
const SIZE_TOKENS = new Set(['--font-scale', '--card-radius', '--card-radius-sm', '--card-pad', '--card-gap'])

function colorTokensOf(block) {
  const names = [...block.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((match) => match[1])
  return [...new Set(names)].filter((name) => !name.startsWith('--btn-') && !SIZE_TOKENS.has(name))
}

const DARK_BLOCK = ruleBlock(APP_VUE, 'page,\n:root')
const APP_COLOR_TOKENS = colorTokensOf(DARK_BLOCK)

/**
 * 每个页面的根节点类名。
 *
 * 注入的变量只落在根节点上，所以根类名写错一个，那个页面就完全不接受自定义
 * 配色（它会静默回落成预设主题，只有翻到那一页才看得出来）。这里直接从各页面
 * 模板抠「第一个 <view> 的第一个 class」，不维护手写名单。
 */
function pageRootClasses() {
  const pagesDir = join(here, '..', 'pages')
  const roots = new Map()
  for (const entry of readdirSync(pagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const file = join(pagesDir, entry.name, 'index.vue')
    if (!existsSync(file)) continue
    const source = readFileSync(file, 'utf8')
    const start = source.indexOf('<template>')
    const end = source.lastIndexOf('</template>')
    const template = (start >= 0 ? source.slice(start, end) : source).replace(/<!--[\s\S]*?-->/g, '')
    // 只认静态 `class="..."`，不能把 `:class="[{...}]"` 当成根类名。
    const match = /\sclass="([^"]+)"/.exec(template)
    if (match) roots.set(entry.name, match[1].trim().split(/\s+/)[0])
  }
  return roots
}

/** 深色主题里某个 token 的原始色值。 */
function appTokenValue(token) {
  const match = new RegExp(`${token}\\s*:\\s*([^;]+);`).exec(DARK_BLOCK)
  return match ? match[1].trim() : ''
}

test('自定义配色覆盖 App.vue 里的每一个颜色变量', () => {
  assert.ok(APP_COLOR_TOKENS.length > 40, `颜色变量数量异常：${APP_COLOR_TOKENS.length}`)
  const covered = Object.keys(customTokens({}))
  const missing = APP_COLOR_TOKENS.filter((token) => !covered.includes(token))
  assert.deepEqual(missing, [], `自定义配色漏了这些变量：${missing.join(' ')}`)
})

test('没有改任何颜色时，自定义配色与深色主题逐项一致', () => {
  const tokens = customTokens({})
  for (const field of CUSTOM_FIELDS) {
    for (const token of field.tokens) {
      assert.equal(
        tokens[token].toLowerCase(),
        appTokenValue(token).toLowerCase(),
        `${field.key} 的默认值应与 App.vue 深色主题的 ${token} 一致`
      )
    }
  }
  // 派生项也要落在原值上，否则点开「自定义」会先跳一下色。
  for (const token of ['--line', '--line-strong', '--hover', '--hover-strong', '--accent-wash', '--accent-gradient']) {
    assert.equal(tokens[token], appTokenValue(token), `${token} 的派生结果应与深色主题一致`)
  }
})

test('字段表本身自洽：键唯一、token 不重复、色板都是合法色值', () => {
  const keys = CUSTOM_FIELDS.map((field) => field.key)
  assert.equal(new Set(keys).size, keys.length, 'field key 不能重复')
  const tokens = CUSTOM_FIELDS.flatMap((field) => field.tokens)
  assert.equal(new Set(tokens).size, tokens.length, '同一个 token 不能挂在两个字段上')
  for (const field of CUSTOM_FIELDS) {
    assert.ok(CUSTOM_DEFAULT_COLORS[field.key], `${field.key} 缺少默认色`)
    assert.ok(field.swatches.length >= 4, `${field.key} 的色板太少`)
    for (const swatch of field.swatches) {
      assert.equal(normalizeHex(swatch), swatch, `${field.key} 的色板里 ${swatch} 不是规范色值`)
    }
  }
  const grouped = CUSTOM_GROUPS.flatMap((group) => CUSTOM_FIELDS.filter((field) => field.group === group.id))
  assert.equal(grouped.length, CUSTOM_FIELDS.length, '每个字段都要落在一个分组里')
})

test('色值归一化与运算', () => {
  assert.equal(normalizeHex('#ABC'), '#aabbcc')
  assert.equal(normalizeHex('aabbcc'), '#aabbcc')
  assert.equal(normalizeHex('#AABBCCdd'), '')
  assert.equal(normalizeHex('red'), '')
  assert.equal(normalizeHex(''), '')
  assert.equal(rgba('#ffffff', 0.14), 'rgba(255, 255, 255, 0.14)')
  assert.equal(mix('#000000', '#ffffff', 0.5), '#808080')
  assert.equal(mix('#000000', '#ffffff', 0), '#000000')
  assert.equal(relativeLuminance('#000000'), 0)
  assert.equal(relativeLuminance('#ffffff').toFixed(2), '1.00')
  assert.equal(isDarkHex('#000000'), true)
  assert.equal(isDarkHex('#ffffff'), false)
})

test('无效色值一律退回默认，不会把非法值注入样式', () => {
  const tokens = customTokens({ page: 'not-a-color', text: '#12' })
  assert.equal(tokens['--page'], CUSTOM_DEFAULT_COLORS.page)
  assert.equal(tokens['--text'], CUSTOM_DEFAULT_COLORS.text)
  const normalized = withDefaults({ surface: 'FFAA00' })
  assert.equal(normalized.surface, '#ffaa00')
})

test('改底色会自动切换叠色方向与阴影', () => {
  const dark = customTokens({ page: '#000000' })
  const light = customTokens({ page: '#ffffff' })
  assert.equal(dark['--hover'], 'rgba(255, 255, 255, 0.06)')
  assert.equal(light['--hover'], 'rgba(0, 0, 0, 0.06)')
  assert.equal(dark['--line'], 'rgba(255, 255, 255, 0.1)')
  assert.equal(light['--line'], 'rgba(0, 0, 0, 0.1)')
  assert.match(dark['--card-shadow'], /rgba\(255, 255, 255/)
  assert.match(light['--card-shadow'], /rgba\(0, 0, 0/)
  assert.equal(customIsDark({ page: '#101010' }), true)
  assert.equal(customIsDark({ page: '#f7f7f7' }), false)
})

test('改主色会带动 wash / line / 渐变，状态色各自派生半透明底', () => {
  const tokens = customTokens({ accent: '#317754', ok: '#4f7257', danger: '#a15a55' })
  assert.equal(tokens['--accent'], '#317754')
  assert.equal(tokens['--accent-wash'], 'rgba(49, 119, 84, 0.14)')
  assert.equal(tokens['--accent-line'], 'rgba(49, 119, 84, 0.45)')
  assert.match(tokens['--accent-gradient'], /^linear-gradient\(135deg, #317754, #[0-9a-f]{6}\)$/)
  // 成功/恢复共用一色，危险/停止共用一色，暂停跟随警告。
  assert.equal(tokens['--resume'], '#4f7257')
  assert.equal(tokens['--stop'], '#a15a55')
  assert.equal(tokens['--resume-soft'], 'rgba(79, 114, 87, 0.14)')
  assert.equal(tokens['--stop-soft'], 'rgba(161, 90, 85, 0.14)')
  assert.equal(tokens['--pause'], tokens['--warn'])
})

test('改底色会把没改过的项换成浅色基准，不会白底白字', () => {
  const tokens = customTokens({ page: '#f2f2f2' })
  assert.equal(tokens['--text'], CUSTOM_LIGHT_COLORS.text)
  assert.equal(tokens['--accent'], CUSTOM_LIGHT_COLORS.accent)
  assert.equal(tokens['--surface'], CUSTOM_LIGHT_COLORS.surface)
  // 用户显式改过的项不被底色翻转覆走。
  const mixed = withDefaults({ page: '#f2f2f2', accent: '#317754' })
  assert.equal(mixed.accent, '#317754')
  assert.equal(mixed.text, CUSTOM_LIGHT_COLORS.text)
  // 页面底色本身永远是用户填的值。
  assert.equal(mixed.page, '#f2f2f2')
})

test('没改过任何颜色时，自定义面板显示的色值就是实际渲染的色值', () => {
  // 设置页用 withDefaults 取显示值，不能用「改过的 || 深色默认」：
  // 那样浅底页面上面板会显示白色正文，而屏幕上是黑色正文。
  assert.ok(
    SETTINGS.includes('withDefaults(store.customTheme)[key]'),
    '设置页要用 withDefaults 取当前生效色值'
  )
  assert.ok(!SETTINGS.includes('store.customTheme[key] || CUSTOM_DEFAULT_COLORS[key]'))
})

test('生成的样式落到每个页面的根节点上，一条规则带 !important', () => {
  const css = customCss({ page: '#123456' })
  const selector = css.slice(0, css.indexOf('{'))
  const selectors = selector.split(',').map((item) => item.trim())
  assert.ok(selectors.includes('.page'), '必须作用在页面根节点上，否则会被 .theme-light 覆盖')
  assert.deepEqual(selectors, PAGE_ROOT_SELECTORS, '选择器列表要与导出的常量一致')
  // 真实页面清单兜底：任何一个页面的根类没被选择器盖住，那一页就不吃自定义配色。
  const roots = pageRootClasses()
  assert.ok(roots.size > 10, `没扫到页面：${roots.size}`)
  for (const [page, root] of roots) {
    assert.ok(
      selectors.includes(`.${root}`),
      `pages/${page} 的根节点 .${root} 不在注入选择器里，自定义配色在那页不生效`
    )
  }
  const declarations = css.slice(css.indexOf('{') + 1, -1).split(';').filter(Boolean)
  assert.ok(declarations.length >= APP_COLOR_TOKENS.length)
  for (const declaration of declarations) {
    assert.match(declaration, /^--[a-z0-9-]+: .+ !important$/, `声明格式不对：${declaration}`)
  }
  const pages = [...css.matchAll(/--page: ([^ ;]+) !important/g)].map((match) => match[1])
  assert.deepEqual(pages, ['#123456'])
  assert.equal(customPageColor({ page: '#123456' }), '#123456')
})

test('store 接线：注入样式、切换预设、改色与恢复默认都走同一条路', () => {
  assert.ok(STORE.includes("const CUSTOM_STYLE_ID = 'pilot-custom-theme'"), '注入的 style 节点要有固定 id')
  assert.ok(STORE.includes('applyCustomThemeStyle()'), 'applyTheme 里要刷新自定义样式')
  assert.ok(STORE.includes("accent === 'custom' ||"), 'setAccent 要接受 custom')
  assert.ok(STORE.includes('export function setCustomColor('), '缺少 setCustomColor')
  assert.ok(STORE.includes('export function resetCustomTheme('), '缺少 resetCustomTheme')
  assert.ok(
    STORE.includes('customIsDark(store.customTheme)'),
    '自定义配色的系统栏明暗要按页面底色亮度决定'
  )
  assert.ok(STORE.includes('loadCustomTheme()'), '启动时要读回保存的颜色')
  // 切换回预设配色时必须把注入的样式删掉，否则用户改了颜色又切回预设，旧色仍在生效。
  assert.match(STORE, /if \(store\.accent !== 'custom'\) \{\s*if \(node\) node\.remove\(\)/)
})

test('对比度与饱饱和度仍能在自定义配色下生效', () => {
  // 注入的 !important 规则会盖掉 .contrast-* / .saturation-*，所以这两档
  // 必须在 customTokens 里参与计算，否则用户点了屏幕不变。
  const low = customTokens({}, { contrast: 'low' })
  const high = customTokens({}, { contrast: 'high' })
  assert.notEqual(low['--line'], high['--line'])
  assert.match(high['--line'], /0\.2\)$/, '高对比度分隔线要更明显')
  const pale = customTokens({ accent: '#2c7671' }, { saturation: 'low' })
  const vivid = customTokens({ accent: '#2c7671' }, { saturation: 'high' })
  assert.notEqual(pale['--accent'], vivid['--accent'])
  // 缺省与标准档位完全一致，既有主题不受影响。
  assert.deepEqual(customTokens({}), customTokens({}, { contrast: 'standard', saturation: 'standard' }))
})

test('调对比度/饱和度会重算注入的样式', () => {
  assert.match(STORE, /export function setContrast[\s\S]{0,300}?applyCustomThemeStyle\(\)/)
  assert.match(STORE, /export function setSaturation[\s\S]{0,300}?applyCustomThemeStyle\(\)/)
  assert.match(STORE, /customCss\(store\.customTheme, \{[\s\S]{0,120}?contrast:/)
})

test('自定义配色下明/暗档位交给页面底色，点了要给反馈而不是默默不生效', () => {
  // 注入的 .page{...!important} 会盖掉 .theme-light，所以浅色/深色挡位在
  // 自定义配色下本来就不起作用；不拦的话用户盯着一个没反应的开关。
  assert.match(
    SETTINGS,
    /chooseTheme\(mode\) \{[\s\S]{0,400}?if \(store\.accent === 'custom'\) \{[\s\S]{0,200}?showToast/,
    '自定义配色下切深浅要提示原因'
  )
  assert.ok(SETTINGS.includes("disabled: store.accent === 'custom'"), '选项要能看出不生效')
  assert.ok(LOCALE.includes('": "') && LOCALE.includes('自定义配色按页面底色自动决定深浅'))
})

test('系统栏背景支持自定义底色', () => {
  assert.ok(NAV_BAR.includes('customPageColor'), 'nav-bar 要走自定义底色')
  assert.match(NAV_BAR, /if \(accent === 'custom'\) return customPageColor\(colors\)/)
})

test('设置页提供「自定义」入口与逐项颜色编辑', () => {
  assert.ok(SETTINGS.includes("value: 'custom'"), '配色网格里要有自定义卡片')
  assert.ok(SETTINGS.includes('v-if="store.accent === \'custom\'"'), '只有选中自定义才展开颜色面板')
  assert.ok(SETTINGS.includes('toggleColorEditor(field.key)'), '每一项要能展开')
  assert.ok(SETTINGS.includes('pickCustomColor(field.key, swatch)'), '色板点击要能生效')
  assert.ok(SETTINGS.includes('applyHexDraft(field.key)'), 'hex 输入要能应用')
  assert.ok(SETTINGS.includes('resetCustomColors'), '要有恢复默认')
  for (const field of CUSTOM_FIELDS) {
    // 字段中文名要出现在设置页的 t('...') 字面量里：i18n 检查靠扫描字面量，
    // 写成 t(field.label) 会让整批词条被当成「字典多余项」。
    assert.ok(SETTINGS.includes(`t('${field.label}')`), `设置页缺少字段标签：${field.label}`)
    assert.ok(LOCALE.includes(`"${field.label}":`), `缺少英文词条：${field.label}`)
  }
  for (const group of CUSTOM_GROUPS) {
    assert.ok(SETTINGS.includes(`t('${group.label}')`), `设置页缺少分组标签：${group.label}`)
    assert.ok(LOCALE.includes(`"${group.label}":`), `缺少英文词条：${group.label}`)
  }
  for (const key of ['自定义颜色', '恢复默认', '应用', '请输入 #RRGGBB 格式的颜色', '已恢复默认配色']) {
    assert.ok(LOCALE.includes(`"${key}":`), `缺少英文词条：${key}`)
  }
})
