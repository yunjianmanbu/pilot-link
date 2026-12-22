/**
 * 手机端看开发版电脑的「电脑端更新」：状态规整 + 页面文案。
 *
 * 为什么从源码里求值而不是 import store：`store/index.js` 依赖 `vue` 与 uni 运行时，
 * 在 node 测试里不可加载（本仓库没有装 vue）。但 `normalizeDesktopUpdate` 是纯函数，
 * 把它连同它用到的状态集合从源码里取出来求值，测到的就是应用真正跑的那份代码，
 * 比字符串匹配牢靠。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const storeSource = readFileSync(join(here, '..', 'store', 'index.js'), 'utf8')
const settingsSource = readFileSync(join(here, '..', 'pages', 'settings', 'index.vue'), 'utf8')
const localeEn = readFileSync(join(here, '..', 'lib', 'locale-en.js'), 'utf8')

/** 取一段以 `start` 开头、括号配对的源码（含起止）。 */
function sliceBlock(source, start) {
  const from = source.indexOf(start)
  assert.ok(from >= 0, `找不到源码片段：${start}`)
  return balanceFrom(source, from)
}

/** 取一个函数的函数体：从签名里的 `{` 开始配对，跳过参数里的括号。 */
function sliceBraces(source, start) {
  const from = source.indexOf(start)
  assert.ok(from >= 0, `找不到源码片段：${start}`)
  const body = source.indexOf('{', from)
  assert.ok(body > from, `片段没有函数体：${start}`)
  const inner = balanceFrom(source, body)
  return source.slice(from, from + (body - from) + inner.length)
}

function balanceFrom(source, from) {
  let depth = 0
  for (let i = from; i < source.length; i += 1) {
    const char = source[i]
    if (char === '{' || char === '[' || char === '(') depth += 1
    else if (char === '}' || char === ']' || char === ')') {
      depth -= 1
      if (depth === 0) return source.slice(from, i + 1)
    }
  }
  throw new Error(`片段没有闭合：${source.slice(from, from + 40)}`)
}

const statuses = sliceBlock(storeSource, 'const DESKTOP_UPDATE_STATUSES = new Set(')
const normalizeSource = sliceBraces(storeSource, 'export function normalizeDesktopUpdate(state) {')
const factory = new Function(
  `${statuses}\n${normalizeSource.replace('export function', 'function')}\nreturn normalizeDesktopUpdate`
)
const normalizeDesktopUpdate = factory()

test('开发版电脑的 channel 不被折成产品版', () => {
  // 手机据此改写文案：dev 电脑不联网，说「下载更新」会让用户以为要走网络。
  assert.equal(normalizeDesktopUpdate({ channel: 'dev' }).channel, 'dev')
})

test('旧电脑端没有 channel 字段时按产品版处理', () => {
  assert.equal(normalizeDesktopUpdate({}).channel, 'production')
  assert.equal(normalizeDesktopUpdate({ channel: 'stable' }).channel, 'production')
})

test('开发版本机取包的状态与进度能被手机正确显示', () => {
  const downloading = normalizeDesktopUpdate({
    channel: 'dev',
    status: 'downloading',
    currentVersion: '1.5.2-dev.202611301200',
    release: { version: '1.5.2-dev.202611301900', notes: '改了更新面板', size: 1024 },
    total: 2048,
    transferred: 512,
    message: '正在从本机更新目录取 v1.5.2-dev.202611301900…'
  })
  assert.equal(downloading.status, 'downloading')
  assert.equal(downloading.channel, 'dev')
  assert.equal(downloading.progress, 25)
  assert.equal(downloading.release.version, '1.5.2-dev.202611301900')
  assert.match(downloading.message, /本机更新目录/)
})

test('本机目录里没有构建时，手机拿到的是可读的原因而不是错误态', () => {
  const idle = normalizeDesktopUpdate({
    channel: 'dev',
    status: 'idle',
    message: '开发版不联网：本机更新目录里还没有开发版安装包（C:\\Users\\x\\AppData\\Roaming\\Pilot Dev\\dev-updates）'
  })
  assert.equal(idle.status, 'idle')
  assert.match(idle.message, /package-dev|本机更新目录/)
})

test('setPath 未知状态与缺字段不会把手机卡在空白', () => {
  const state = normalizeDesktopUpdate({ channel: 'dev', status: 'teleporting' })
  assert.equal(state.status, 'idle')
  assert.equal(state.release, null)
  assert.equal(state.progress, 0)
  assert.equal(normalizeDesktopUpdate(null), null)
})

test('设置页给开发版电脑换了不联网的措辞', () => {
  assert.match(settingsSource, /正在检查本机更新目录…/)
  assert.match(settingsSource, /正在从本机取新构建…/)
  assert.match(settingsSource, /这台是开发版电脑，不联网/)
  // 取包按钮按 channel 分流：dev 说「取用本机构建」（不联网），产品版仍说「下载更新」。
  // 文案要写成两个 `t('字面量')`，拼在 t() 的参数里会让 i18n 校验当成字典多余。
  assert.match(settingsSource, /desktopDownloadLabel\(\) \{\s*return this\.desktopIsDevChannel \? t\('取用电脑本机构建'\) : t\('下载更新'\)/)
  assert.match(settingsSource, /\{\{ desktopDownloadLabel \}\}/)
})

test('开发版电脑给出的原因会显示在设置页', () => {
  // 目录没包/清单坏了时状态是 idle，只显示「尚未检查」会让人不知道要先出包。
  assert.match(settingsSource, /desktopChannelHint\(\)\s*\{/)
  assert.match(settingsSource, /v-if="desktopChannelHint"/)
})

test('这些 dev 文案都有英文译文', () => {
  for (const key of ['正在检查本机更新目录…', '正在从本机取新构建…', '取用电脑本机构建', '下载更新']) {
    assert.ok(localeEn.includes(`"${key}"`), `locale-en.js 缺少译文：${key}`)
  }
})
