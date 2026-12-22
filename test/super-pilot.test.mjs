/**
 * 手机端的「无任务时重启电脑端」与「超级 Pilot」：
 * store 里的新动作从源码切片求值（测到的是真正跑的代码），页面入口与词典再静态断言。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const storeSource = readFileSync(join(root, 'store', 'index.js'), 'utf8')
const settingsSource = readFileSync(join(root, 'pages', 'settings', 'index.vue'), 'utf8')
const superPage = readFileSync(join(root, 'pages', 'super-pilot', 'index.vue'), 'utf8')
const pagesJson = readFileSync(join(root, 'pages.json'), 'utf8')
const localeEn = readFileSync(join(root, 'lib', 'locale-en.js'), 'utf8')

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

const names = [
  'normalizeAppRestartState',
  'unsupportedAppRestart',
  'loadAppRestartState',
  'restartDesktopWhenIdle',
  'cancelDesktopRestartWhenIdle',
  'unsupportedSuperPilot',
  'offlineSuperPilot',
  'loadSuperMessages',
  'loadSuperPilot',
  'sendSuperPilot',
  'cancelSuperPilot',
  'resetSuperPilot',
  'rescueSuperPilot'
]

function extract(name) {
  const re = new RegExp(`(?:export\\s+)?(?:async\\s+)?function ${name}\\(`)
  const match = re.exec(storeSource)
  assert.ok(match, `store 缺少函数：${name}`)
  const body = storeSource.indexOf('{', match.index)
  assert.ok(body > match.index, `函数没有函数体：${name}`)
  const inner = balanceFrom(storeSource, body)
  const text = storeSource.slice(match.index, match.index + (body - match.index) + inner.length)
  return text.replace(/^export\s+/, '')
}

const pieces = names.map(extract)
assert.ok(storeSource.includes('const SUPER_TIMEOUT = 30_000'), '缺少 SUPER_TIMEOUT')

/** 在一个作用域里求值这批动作：request 记录调用，store 用普通对象。 */
function actions(responder, options = {}) {
  const requests = []
  const store = {}
  let online = options.online !== false
  const request = async (method, params, timeout) => {
    requests.push({ method, params, timeout })
    return responder(method)
  }
  const client = { isConnected: () => online }
  const t = (text) => text
  const factory = new Function(
    'request',
    'store',
    'client',
    't',
    [
      'const SUPER_TIMEOUT = 30_000',
      ...pieces,
      'return { normalizeAppRestartState, loadAppRestartState, restartDesktopWhenIdle, cancelDesktopRestartWhenIdle, loadSuperPilot, sendSuperPilot, cancelSuperPilot, resetSuperPilot, rescueSuperPilot }'
    ].join('\n')
  )
  const api = factory(request, store, client, t)
  return { ...api, requests, store, setOnline: (value) => { online = value } }
}

test('normalizeAppRestartState 归一电脑端状态，缺字段时保守处理', () => {
  const target = actions(() => ({}))
  const state = target.normalizeAppRestartState({ activeRuns: '2', restartWhenIdle: true, message: '排队中', at: '2026-01-01T00:00:00.000Z' })
  assert.deepEqual(state, { activeRuns: 2, restartWhenIdle: true, message: '排队中', at: '2026-01-01T00:00:00.000Z' })
  assert.equal(target.normalizeAppRestartState(null), null)
  assert.equal(target.normalizeAppRestartState({}).activeRuns, null)
  assert.equal(target.normalizeAppRestartState({ activeRuns: -3 }).activeRuns, 0)
})

test('空闲重启发 app.restartWhenIdle，状态写回 store 且 busy 复位', async () => {
  const target = actions(() => ({ ok: false, state: { activeRuns: 2, restartWhenIdle: true, message: '等待任务结束' } }))
  const result = await target.restartDesktopWhenIdle()
  assert.equal(target.requests[0].method, 'app.restartWhenIdle')
  assert.equal(result.ok, false)
  assert.equal(target.store.appRestart.restartWhenIdle, true)
  assert.equal(target.store.appRestart.activeRuns, 2)
  assert.equal(target.store.appRestartBusy, false)
})

test('取消空闲重启发 app.cancelRestartWhenIdle', async () => {
  const target = actions(() => ({ state: { activeRuns: 1, restartWhenIdle: false, message: '' } }))
  const state = await target.cancelDesktopRestartWhenIdle()
  assert.equal(target.requests[0].method, 'app.cancelRestartWhenIdle')
  assert.equal(state.restartWhenIdle, false)
  assert.equal(target.store.appRestart.restartWhenIdle, false)
  assert.equal(target.store.appRestartBusy, false)
})

test('未连接时读重启状态直接返回 null，不发请求', async () => {
  const target = actions(() => ({}), { online: false })
  const state = await target.loadAppRestartState()
  assert.equal(state, null)
  assert.equal(target.requests.length, 0)
})

test('旧电脑端不支持 app.* 时 loadAppRestartState 不抛错', async () => {
  const target = actions(() => {
    throw new Error('手机端不支持该操作：app.state')
  })
  const state = await target.loadAppRestartState()
  assert.equal(state, null)
  assert.equal(target.store.appRestart, null)
})

test('loadSuperPilot 读状态与消息，superSupported 置 true', async () => {
  const target = actions((method) => {
    if (method === 'super.status') return { status: { state: 'ready', model: 'm', workspace: '/w', autonomy: { active: true, blockers: [] } } }
    if (method === 'super.messages') return { messages: [{ id: '1', role: 'user', content: 'hi', createdAt: '' }] }
    return {}
  })
  const status = await target.loadSuperPilot()
  assert.equal(status.state, 'ready')
  assert.equal(target.store.superSupported, true)
  assert.equal(target.store.superMessages.length, 1)
  assert.equal(target.store.superLoading, false)
  assert.deepEqual(target.requests.map((item) => item.method), ['super.status', 'super.messages'])
})

test('旧电脑端不认识 super.* 时把 superSupported 置 false 而不是报错', async () => {
  const target = actions(() => {
    throw new Error('手机端不支持该操作：super.status')
  })
  const status = await target.loadSuperPilot()
  assert.equal(status, null)
  assert.equal(target.store.superSupported, false)
  assert.equal(target.store.superError, '')
  assert.equal(target.store.superLoading, false)
})

test('sendSuperPilot 空指令直接拒绝；电脑回 ok:false 时抛电脑给的原因', async () => {
  const target = actions(() => ({ ok: false, error: '模型未配置' }))
  await assert.rejects(() => target.sendSuperPilot('   '), /指令为空/)
  assert.equal(target.requests.length, 0)
  await assert.rejects(() => target.sendSuperPilot('看看日志'), /模型未配置/)
  assert.equal(target.requests[0].method, 'super.send')
  assert.equal(target.requests[0].params.prompt, '看看日志')
  assert.equal(target.store.superBusy, '')
})

test('rescueSuperPilot 返回抢救明细并刷新状态', async () => {
  const target = actions((method) => {
    if (method === 'super.rescue') return { result: { at: 't', actions: [{ label: '取消运行', ok: true, detail: '2 个' }] } }
    if (method === 'super.status') return { status: { state: 'ready' } }
    if (method === 'super.messages') return { messages: [] }
    return {}
  })
  const result = await target.rescueSuperPilot()
  assert.equal(result.actions[0].label, '取消运行')
  assert.equal(target.store.superStatus.state, 'ready')
  assert.equal(target.store.superBusy, '')
})

test('设置页有「重启电脑端」卡片，并能打开超级 Pilot 页', () => {
  assert.ok(settingsSource.includes('id="settings-app-restart"'), '设置页缺少重启卡片')
  assert.ok(settingsSource.includes('restartDesktopWhenIdleAction'), '设置页缺少重启动作')
  assert.ok(settingsSource.includes('cancelDesktopRestartWhenIdleAction'), '设置页缺少取消空闲重启动作')
  assert.ok(settingsSource.includes('openSuperPilot'), '设置页缺少超级 Pilot 入口')
  assert.ok(settingsSource.includes("'/pages/super-pilot/index'"), '入口没有指向超级 Pilot 页')
})

test('超级 Pilot 页注册到 pages.json 并调用抢救与对话动作', () => {
  assert.ok(pagesJson.includes('"path": "pages/super-pilot/index"'), 'pages.json 没有注册超级 Pilot 页')
  assert.ok(superPage.includes('rescueSuperPilot'), '页面缺少一键抢救')
  assert.ok(superPage.includes('sendSuperPilot'), '页面缺少发送指令')
  assert.ok(superPage.includes('superSupported === false'), '页面没有旧版电脑端提示')
})

test('英文词典覆盖新增文案', () => {
  for (const key of [
    '重启电脑端',
    '空闲时重启',
    '取消空闲重启',
    '超级 Pilot',
    '一键抢救',
    '新会话',
    '这台电脑的 Pilot 版本较旧，不支持从手机使用超级 Pilot。请先在电脑上升级 Pilot。',
    '指令为空',
    '上次抢救结果'
  ]) {
    assert.ok(localeEn.includes(`"${key}"`), `locale-en.js 缺少译文：${key}`)
  }
})
