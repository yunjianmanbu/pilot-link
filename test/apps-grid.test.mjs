import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

/**
 * 手机端「应用」页：电脑端启用的每个小程序 / 网页应用在这里是一张入口卡片。
 * 卡片按三列网格排，一屏能看到全部入口；每张卡只有 ~220rpx 宽，
 * 所以名称和说明都限两行，动作名换成个数，否则整行药丸会溢出列宽。
 */
const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'pages', 'apps', 'index.vue'), 'utf8')
const detailSource = readFileSync(join(here, '..', 'pages', 'apps', 'detail.vue'), 'utf8')
const storeSource = readFileSync(join(here, '..', 'store', 'index.js'), 'utf8')
const locale = readFileSync(join(here, '..', 'lib', 'locale-en.js'), 'utf8')

test('应用入口按三列网格排，空态横跨整行', () => {
  assert.ok(source.includes('.apps-body {'))
  assert.ok(
    source.includes('grid-template-columns: repeat(3, minmax(0, 1fr));'),
    '应用列表应是三列网格'
  )
  assert.ok(source.includes('grid-column: 1 / -1;'), '空态 / 加载态要占满整行')
})

test('卡片不再叠加 margin-bottom，间距交给网格 gap', () => {
  const cardBlock = source.slice(source.indexOf('.app-card {'), source.indexOf('.app-card:active'))
  assert.ok(!cardBlock.includes('margin-bottom'), '网格里再写 margin-bottom 会让列间高度不一致')
  assert.ok(cardBlock.includes('min-width: 0;'), '网格单元要允许收缩')
  assert.ok(cardBlock.includes('padding: 20rpx 16rpx;'), '三列卡片的通用内边距会把文字挤没')
})

test('名称与说明各限两行，长文本不会把卡片撑高', () => {
  const block = source.slice(source.indexOf('.app-title {'), source.indexOf('.app-note {'))
  assert.equal(block.match(/-webkit-line-clamp: 2;/g)?.length, 2, '名称与说明都应两行截断')
  assert.ok(!block.includes('white-space: nowrap;'), '三列宽下名称单行截断会看不出是什么')
})

test('未启用与动作数走同一行小字，动作名不再逐条列出', () => {
  assert.ok(source.includes("class=\"app-note\""))
  assert.ok(source.includes("{{ t('{v1} 个动作', { v1: app.actions.length }) }}"))
  assert.ok(source.includes(":class=\"{ 'is-off': !app.enabled }\""), '未启用卡片要能整体降透明度')
  assert.ok(!source.includes('app-action-chip'), '三列里不应再逐条列出动作药丸')
  assert.ok(locale.includes('"{v1} 个动作": "{v1} actions"'), '新增文案缺英文翻译')
})

test('每张卡片仍然整卡可点，网页应用提示不变', () => {
  assert.ok(source.includes('@click="openApp(app)"'))
  assert.ok(source.includes("uni.navigateTo({ url: `/pages/apps/detail?pluginId=${encodeURIComponent(app.id)}` })"))
  assert.ok(source.includes("t('这个应用自带网页，请在电脑上用浏览器或客户端内置浏览器打开。')"))
})

/**
 * 绑了链接的应用（网关地址 / 自己写的 H5）：手机上点卡片就是打开那个网页，
 * 不再弹「请在电脑上打开」。判断放在 type === 'web' 之前，因为绑定链接的应用
 * 本来就该是 web 类型，但旧清单可能只给了 url 没给 type。
 */
test('绑了链接的应用直接在内置预览页打开', () => {
  assert.ok(source.includes('if (app.url)'), '入口要先看有没有绑定链接')
  assert.ok(source.includes("openWebPreview(app.url, app.title)"), '要复用页面栈里的预览页，返回才能回列表')
  assert.ok(source.includes("from '../../lib/files.js'"), '预览入口从 lib/files.js 引入')
  const urlBranch = source.indexOf('if (app.url)')
  const webBranch = source.indexOf("if (app.type === 'web')")
  assert.ok(urlBranch > 0 && webBranch > urlBranch, '绑定链接的分支要排在「只能去电脑上打开」提示之前')
})

/**
 * 「Pilot 改造」：应用目录自己就是工作区，改造会话必须落在那个目录里。
 * 卡片整卡已经绑了 openApp，按钮漏写 .stop 会一次跳两个页面。
 */
test('列表卡片与详情页顶栏都有 Pilot 改造入口', () => {
  assert.ok(source.includes('@click.stop="pilotApp(app)"'), '卡片里的按钮必须 stop，否则会连带打开详情页')
  assert.ok(source.includes('class="app-pilot"'))
  assert.ok(source.includes('startAppChat'), '列表页要复用 store 里的同一个入口')
  assert.ok(source.includes("uni.navigateTo({ url: '/pages/chat/index?new=1' })"))
  assert.ok(detailSource.includes('@click="pilotApp"'), '详情页顶栏也要能开改造会话')
  assert.ok(detailSource.includes('startAppChat(this.pluginId)'))
  assert.ok(locale.includes('"Pilot 改造"'), '新增按钮文案缺英文翻译')
})

test('改造会话的目录与开场白由电脑端给，手机端不传路径', () => {
  assert.ok(storeSource.includes("request('apps.chat', { pluginId: id }, LONG_TIMEOUT)"))
  assert.ok(storeSource.includes('await refreshSessions(true)'), '新工作区要重读一次，否则列表里找不到')
  assert.ok(storeSource.includes("startNewChat(path, String(record.prompt || ''))"), '开场白要预填进新对话')
  assert.ok(
    !/apps\.chat',\s*\{\s*pluginId:\s*id,\s*(workspacePath|dir)/.test(storeSource),
    '请求里不能带手机指定的路径'
  )
})
