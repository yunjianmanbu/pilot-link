/**
 * 手机端的「空闲重启」：电脑有任务时排队，任务结束后自己装。
 *
 * store 里新增的两个动作只依赖 `request`、`store` 和 `normalizeDesktopUpdate`，
 * 所以从源码取出来注入假实现求值——测到的是应用真正跑的那份代码，而不是字符串匹配。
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

function sliceBlock(source, start) {
  const from = source.indexOf(start)
  assert.ok(from >= 0, `找不到源码片段：${start}`)
  return balanceFrom(source, from)
}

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
const idleSource = sliceBraces(storeSource, 'export async function installDesktopUpdateWhenIdle() {')
const cancelSource = sliceBraces(storeSource, 'export async function cancelDesktopIdleInstall() {')
const installSource = sliceBraces(storeSource, 'export async function installDesktopUpdate() {')

/** 把两个动作放到同一个作用域里求值，返回它们与记录下来的请求。 */
function actions(responder) {
  const requests = []
  const store = { desktopUpdate: null }
  const request = async (method, params, timeout) => {
    requests.push({ method, params, timeout })
    return responder(method)
  }
  const factory = new Function(
    'request',
    'store',
    [
      statuses,
      normalizeSource.replace('export function', 'function'),
      idleSource.replace('export async function', 'async function'),
      cancelSource.replace('export async function', 'async function'),
      installSource.replace('export async function', 'async function'),
      'return { installDesktopUpdateWhenIdle, cancelDesktopIdleInstall, installDesktopUpdate }'
    ].join('\n')
  )
  return { ...factory(request, store), requests, store }
}

test('排定空闲重启发给电脑的是 update.installIdle', async () => {
  const target = actions(() => ({ state: { status: 'ready', installWhenIdle: true, activeRuns: 2 } }))
  const state = await target.installDesktopUpdateWhenIdle()

  assert.equal(target.requests.length, 1)
  assert.equal(target.requests[0].method, 'update.installIdle')
  assert.equal(state.installWhenIdle, true)
  // 状态回写进 store，设置页不用再拉一次。
  assert.equal(target.store.desktopUpdate.installWhenIdle, true)
})

test('取消空闲重启发给电脑的是 update.cancelIdle', async () => {
  const target = actions(() => ({ state: { status: 'ready', installWhenIdle: false } }))
  const state = await target.cancelDesktopIdleInstall()

  assert.equal(target.requests[0].method, 'update.cancelIdle')
  assert.equal(state.installWhenIdle, false)
  assert.equal(target.store.desktopUpdate.installWhenIdle, false)
})

test('旧电脑端不回 state 时动作不会抛错', () => {
  const target = actions(() => ({}))
  return target.installDesktopUpdateWhenIdle().then((state) => assert.equal(state, null))
})

test('点立即安装时电脑恰好有任务：不报错，改回排队状态', async () => {
  // 电脑端遇忙不再抛「请等任务结束」，而是回 ok:false + 已排定的状态；
  // 手机必须看 ok，否则会把「已排队」提示成「正在重启」。
  const target = actions(() => ({
    ok: false,
    state: { status: 'ready', installWhenIdle: true, activeRuns: 2 },
  }))
  const result = await target.installDesktopUpdate()

  assert.equal(target.requests[0].method, 'update.install')
  assert.equal(result.ok, false)
  assert.equal(result.state.installWhenIdle, true)
  assert.equal(target.store.desktopUpdate.installWhenIdle, true)
})

test('电脑真的开始安装时 installDesktopUpdate 报 ok', async () => {
  const target = actions(() => ({}))
  const result = await target.installDesktopUpdate()
  assert.equal(result.ok, true)
})

test('activeRuns 缺失按 null 表示「不知道」，不能当成有任务在跑', () => {  const factory = new Function(
    `${statuses}\n${normalizeSource.replace('export function', 'function')}\nreturn normalizeDesktopUpdate`
  )
  const normalize = factory()

  assert.equal(normalize({ status: 'ready' }).activeRuns, null)
  assert.equal(normalize({ status: 'ready', activeRuns: 3 }).activeRuns, 3)
  assert.equal(normalize({ status: 'ready', activeRuns: -4 }).activeRuns, 0)
  assert.equal(normalize({ status: 'ready', activeRuns: 'x' }).activeRuns, null)
})

test('设置页按任务数切换按钮：忙着就排队，排了就给取消', () => {
  // 有任务时不能给「安装并重启」——那会中断任务；给「空闲时重启」。
  assert.match(
    settingsSource,
    /v-if="desktopCanInstall && desktopBusy > 0 && !desktopIdleQueued"[\s\S]{0,260}?idleInstallDesktopUpdateAction/
  )
  assert.match(settingsSource, /v-if="desktopIdleQueued"[\s\S]{0,220}?cancelIdleInstallDesktopUpdateAction/)
  // 空闲时仍然是原来的「安装并重启」。
  assert.match(
    settingsSource,
    /v-if="desktopCanInstall && desktopBusy === 0 && !desktopIdleQueued"[\s\S]{0,260}?installDesktopUpdateAction/
  )
  assert.match(settingsSource, /desktopBusy\(\)\s*\{/)
  assert.match(settingsSource, /desktopIdleQueued\(\)\s*\{/)
})

test('空闲重启的文案都有英文译文', () => {
  for (const key of [
    '空闲时重启',
    '取消空闲重启',
    '已排定空闲重启：{v1} 个任务全部结束后，电脑会自动安装并重启。',
    '已排定空闲重启：电脑马上会安装并重启。',
    '当前有 {v1} 个任务执行中。现在安装会中断它们；可以点「空闲时重启」，等任务结束后电脑自己装。',
    '检查和下载由电脑执行；安装后电脑会重启，手机稍后自动重连。有任务在执行时排到空闲后自动装。',
    '已排定空闲重启：{v1} 个任务结束后电脑自动安装',
    '正在安装更新，电脑会重启',
    '已取消空闲重启'
  ]) {
    assert.ok(localeEn.includes(`"${key}"`), `locale-en.js 缺少译文：${key}`)
  }
})
