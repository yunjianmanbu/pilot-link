import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * 手机连上**产品版**电脑时（`device.info.capabilities.evolution === false`），
 * 整套自进化入口与通知都不该出现，也不该往这些处理器发请求——产品版根本没挂载
 * 它们，请求只会换来一串「电脑端不支持」的错误。
 *
 * 断言对象是源码：uni-app 的单文件组件没有可跑的渲染测试，这里钉住的是
 * 「哪个入口受哪个布尔值控制、哪些请求在入口处早退」这几条接线。
 */
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8')

const sessions = read('pages/sessions/index.vue')
const settings = read('pages/settings/index.vue')
const evolution = read('pages/evolution/index.vue')
const store = read('store/index.js')

test('首页加号里的「进化」入口受 evolutionHost 控制', () => {
  // 进化不再占顶栏一格，2026-12 起收进右下角加号；控制它的仍是同一个能力位。
  assert.match(
    sessions,
    /<view v-if="evolutionHost" class="fab-item" @click="pickEvolution">/,
    '加号菜单里的「进化」入口没有按 evolutionHost 隐藏',
  )
  assert.ok(
    sessions.includes('evolutionHostAvailable,'),
    '会话页没有引入 evolutionHostAvailable',
  )
  assert.match(
    sessions,
    /evolutionHost\(\) \{\s*return evolutionHostAvailable\(\)/,
    '会话页的 evolutionHost 计算属性没接上 store 的能力位',
  )
})

test('设置页的「进化」按钮与提示、以及通知分区都受 evolutionHost 控制', () => {
  assert.match(
    settings,
    /<button v-if="evolutionHost" class="btn ghost small-btn" @click="openEvolution">/,
    '设置页「进化」按钮没有按 evolutionHost 隐藏',
  )
  assert.match(
    settings,
    /<text v-if="evolutionHost" class="hint">\s*\{\{ t\('内视、模块自检/,
    '「进化」说明文案没有跟着隐藏',
  )
  // 通知分区读写的是 reflect.* 设置，产品版不挂载：分区与目录项都不出现。
  // 写法保留 `activeSection ===` 开头，settings-nav.test.mjs 按这个前缀数卡片。
  assert.match(
    settings,
    /v-if="activeSection === 'settings-notify' && evolutionHost"/,
  )
  assert.match(
    settings,
    /navItems\(\) \{\s*if \(this\.evolutionHost\) return this\.settingsNavItems\s*return this\.settingsNavItems\.filter\(\(item\) => item\.id !== 'settings-notify'\)/,
  )
  assert.ok(
    settings.includes('v-for="item in navItems"'),
    '目录没有改用过滤后的 navItems',
  )
})

test('停在通知分区时切到产品版会退回连接分区，不留空白', () => {
  assert.match(
    settings,
    /evolutionHost\(available\) \{\s*if \(!available && this\.activeSection === 'settings-notify'\) \{\s*this\.activeSection = 'settings-connection'/,
  )
})

test('进化页在产品版只给空态：页签、下拉刷新和请求全部不出现', () => {
  assert.match(evolution, /<view v-if="!evolutionHost" class="evo-empty evo-host-absent">/)
  assert.match(evolution, /<view v-if="evolutionHost" class="evo-tabs">/)
  assert.match(evolution, /<scroll-view\s+v-if="evolutionHost"\s+class="evo-scroll"/)
  assert.match(
    evolution,
    /async refreshNow\(\) \{\s*\/\/[^\n]*\n\s*if \(!this\.evolutionHost\) return/,
    'refreshNow 没有在产品版早退',
  )
  assert.match(
    evolution,
    /async refreshPersonal\(\) \{\s*if \(!this\.evolutionHost\) return/,
    'refreshPersonal 没有在产品版早退',
  )
  assert.match(
    evolution,
    /startPolling\(\) \{\s*this\.stopPolling\(\)\s*if \(!this\.evolutionHost\) return/,
    '轮询没有在产品版早退',
  )
})

test('store 里的进化类请求都在入口处早退', () => {
  const earlyReturn = (name) => {
    const start = store.indexOf(`export async function ${name}(`)
    assert.notEqual(start, -1, `${name} 不存在`)
    const block = store.slice(start, store.indexOf('\n}', start))
    assert.ok(
      block.includes('evolutionHostAvailable()'),
      `${name} 没有在产品版早退`,
    )
  }
  earlyReturn('refreshEvolution')
  earlyReturn('loadEvolutionPersonal')
  earlyReturn('refreshEvolve')
})

test('进化类通知在产品版不入铃铛，未知电脑仍按可用处理', () => {
  assert.ok(
    store.includes(
      'if (!evolutionHostAvailable() && isEvolutionNoticeTopic(event.topic)) break',
    ),
    'notice 分支没有按能力位过滤进化主题',
  )
  assert.match(
    store,
    /export function evolutionHostAvailable\(\) \{\s*return store\.evolutionHost !== false/,
    'null 必须按「可能提供」处理，否则握手前会闪一下',
  )
  assert.ok(
    store.includes('store.evolutionHost = data.capabilities.evolution !== false'),
    'device.info 只认明确的 false',
  )
  assert.ok(
    store.includes('store.evolutionHost = null'),
    '换电脑后能力位要重置为未知',
  )
})
