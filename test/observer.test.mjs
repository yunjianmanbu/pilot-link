/**
 * 手机端的观察者（只读任务简报 + 问答）：
 * store 里的动作从源码切片求值（测到的是真正跑的代码），页面入口与词典再静态断言。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const storeSource = readFileSync(join(root, 'store', 'index.js'), 'utf8')
const chatSource = readFileSync(join(root, 'pages', 'chat', 'index.vue'), 'utf8')
const observerPage = readFileSync(join(root, 'pages', 'observer', 'index.vue'), 'utf8')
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
  'normalizeObserverScope',
  'unsupportedObserver',
  'observerParams',
  'loadObserverBrief',
  'askObserver',
  'clearObserverAsked'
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
assert.ok(storeSource.includes("const OBSERVER_SCOPES = ['run', 'session', 'workspace']"), '缺少 OBSERVER_SCOPES')

/** 在一个作用域里求值这批动作：request 记录调用，store 用普通对象。 */
function actions(responder, options = {}) {
  const requests = []
  const store = {
    observerScope: 'run',
    observerBrief: null,
    observerLoading: false,
    observerAsking: false,
    observerError: '',
    observerAsked: [],
    observerSupported: null
  }
  let online = options.online !== false
  const request = async (method, params, timeout) => {
    requests.push({ method, params, timeout })
    return responder(method, params)
  }
  const client = { isConnected: () => online }
  const t = (text) => text
  const LONG_TIMEOUT = 60_000
  const factory = new Function(
    'request',
    'store',
    'client',
    't',
    'LONG_TIMEOUT',
    [
      "const OBSERVER_SCOPES = ['run', 'session', 'workspace']",
      ...pieces,
      'return { normalizeObserverScope, observerParams, loadObserverBrief, askObserver, clearObserverAsked }'
    ].join('\n')
  )
  const api = factory(request, store, client, t, LONG_TIMEOUT)
  return { ...api, requests, store, setOnline: (value) => { online = value } }
}

test('normalizeObserverScope 只认三种范围，其余退回最新任务', () => {
  const target = actions(() => ({}))
  assert.equal(target.normalizeObserverScope('run'), 'run')
  assert.equal(target.normalizeObserverScope(' session '), 'session')
  assert.equal(target.normalizeObserverScope('workspace'), 'workspace')
  assert.equal(target.normalizeObserverScope('everything'), 'run')
  assert.equal(target.normalizeObserverScope(''), 'run')
  assert.equal(target.normalizeObserverScope(null), 'run')
  assert.equal(target.normalizeObserverScope(42), 'run')
})

test('observerParams 只带非空会话与工作区，范围先归一', () => {
  const target = actions(() => ({}))
  assert.deepEqual(target.observerParams('s1', 'bogus', '/w'), { scope: 'run', sessionId: 's1', workspacePath: '/w' })
  assert.deepEqual(target.observerParams('', 'session', '   '), { scope: 'session' })
})

test('loadObserverBrief 读简报写回 store，observerSupported 置 true', async () => {
  const target = actions(() => ({ brief: { sessionId: 's1', scope: 'run', status: 'running', stepCount: 3 } }))
  const brief = await target.loadObserverBrief('s1', 'run', '/w')
  assert.equal(target.requests[0].method, 'observer.brief')
  assert.equal(target.requests[0].timeout, 60_000)
  assert.deepEqual(target.requests[0].params, { scope: 'run', sessionId: 's1', workspacePath: '/w' })
  assert.equal(brief.stepCount, 3)
  assert.equal(target.store.observerBrief.stepCount, 3)
  assert.equal(target.store.observerSupported, true)
  assert.equal(target.store.observerError, '')
  assert.equal(target.store.observerLoading, false)
})

test('未连接时读简报直接返回 null，不发请求', async () => {
  const target = actions(() => ({}), { online: false })
  const brief = await target.loadObserverBrief('s1', 'run')
  assert.equal(brief, null)
  assert.equal(target.requests.length, 0)
  assert.equal(target.store.observerSupported, null)
})

test('旧电脑端不认识 observer.* 时把 observerSupported 置 false 而不是报错', async () => {
  const target = actions(() => {
    throw new Error('手机端不支持该操作：observer.brief')
  })
  const brief = await target.loadObserverBrief('s1', 'run')
  assert.equal(brief, null)
  assert.equal(target.store.observerSupported, false)
  assert.equal(target.store.observerError, '')
  assert.equal(target.store.observerLoading, false)
})

test('读简报被其他错误打断时把原因写进 observerError', async () => {
  const target = actions(() => {
    throw new Error('电脑端没有这个会话')
  })
  const brief = await target.loadObserverBrief('s1', 'session')
  assert.equal(brief, null)
  assert.equal(target.store.observerError, '电脑端没有这个会话')
  assert.equal(target.store.observerLoading, false)
})

test('askObserver 空问题直接拒绝；空回答记成失败而不是空成功', async () => {
  const target = actions(() => ({ answer: '   ' }))
  await assert.rejects(() => target.askObserver('  ', 's1', 'run'), /请输入要问的问题/)
  assert.equal(target.requests.length, 0)
  assert.equal(target.store.observerAsked.length, 0)

  await assert.rejects(() => target.askObserver('现在卡在哪？', 's1', 'run'), /观察者没有返回内容/)
  assert.equal(target.requests[0].method, 'observer.ask')
  assert.equal(target.store.observerAsked.length, 1)
  assert.equal(target.store.observerAsked[0].pending, false)
  assert.equal(target.store.observerAsked[0].error, '观察者没有返回内容，请再问一次')
  assert.equal(target.store.observerAsking, false)
})

test('askObserver 成功后记下回答与模型，问答不会写进主会话', async () => {
  const target = actions(() => ({ answer: ' 卡在等模型下一步 ', model: 'deepseek-chat' }))
  const entry = await target.askObserver('现在卡在哪？', 's1', 'workspace', '/w')
  assert.equal(target.requests[0].method, 'observer.ask')
  assert.deepEqual(target.requests[0].params, {
    scope: 'workspace',
    sessionId: 's1',
    workspacePath: '/w',
    question: '现在卡在哪？'
  })
  assert.equal(entry.answer, '卡在等模型下一步')
  assert.equal(entry.model, 'deepseek-chat')
  assert.equal(entry.pending, false)
  assert.equal(target.store.observerAsked[0].answer, '卡在等模型下一步')
  assert.equal(target.store.observerAsking, false)
})

test('clearObserverAsked 清空问答并把 asking 复位', () => {
  const target = actions(() => ({}))
  target.store.observerAsked = [{ id: 'x', question: 'q', pending: false, answer: 'a', model: '', error: '' }]
  target.store.observerAsking = true
  target.clearObserverAsked()
  assert.deepEqual(target.store.observerAsked, [])
  assert.equal(target.store.observerAsking, false)
})

test('会话页有观察者入口并带着会话跳转到观察者页', () => {
  assert.ok(chatSource.includes("t('观察者')"), '会话页「更多」菜单缺少观察者入口')
  assert.ok(chatSource.includes('openObserver()'), '会话页没有 openObserver 方法')
  assert.ok(chatSource.includes("'/pages/observer/index'") || chatSource.includes('`/pages/observer/index?'), '入口没有指向观察者页')
  assert.ok(chatSource.includes('sessionId='), '跳转没有带会话 id')
})

test('观察者页注册到 pages.json 并区分“不支持”与普通错误', () => {
  assert.ok(pagesJson.includes('"path": "pages/observer/index"'), 'pages.json 没有注册观察者页')
  assert.ok(observerPage.includes('loadObserverBrief'), '页面缺少读简报')
  assert.ok(observerPage.includes('askObserver'), '页面缺少提问动作')
  assert.ok(observerPage.includes('clearObserverAsked'), '页面没有清理问答记录')
  assert.ok(observerPage.includes('observerSupported === false'), '页面没有旧版电脑端提示')
})

test('英文词典覆盖观察者新增文案', () => {
  for (const key of [
    '观察者',
    '任务简报',
    '问观察者',
    '提问失败',
    '请输入要问的问题',
    '观察者没有返回内容，请再问一次',
    '这台电脑的 Pilot 版本较旧，不支持从手机使用观察者。请先在电脑上升级 Pilot。'
  ]) {
    assert.ok(localeEn.includes(`"${key}"`), `locale-en.js 缺少译文：${key}`)
  }
})
