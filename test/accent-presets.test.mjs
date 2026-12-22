/**
 * 配色预设的三份白名单必须是同一份：设置页列出哪些、store 接受哪些、storage 存/读哪些。
 *
 * 这份断言是被一个真故障逼出来的：设置页第一项「梦」传给 store 的 setAccent 后
 * 被白名单挡住，回落成「黑白」，于是用户点「梦」看到的是黑白，重启后 loadAccent
 * 又读出 graphite，看起来像「选了不生效、还自己变了」。
 *
 * 三处都是手写 if 链，加配色时最容易只改其中一两处，所以直接比对源码里的集合，
 * 而不是各写一份预期值——后者只能证明「我记得的这份清单是对的」。
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SETTINGS = readFileSync(join(ROOT, 'pages', 'settings', 'index.vue'), 'utf8')
const STORE = readFileSync(join(ROOT, 'store', 'index.js'), 'utf8')
const STORAGE = readFileSync(join(ROOT, 'lib', 'storage.js'), 'utf8')

/** 截取一段源码：从 marker 起到其后第一个「整行只有收尾符」的位置。 */
function block(text, marker) {
  const start = text.indexOf(marker)
  assert.notEqual(start, -1, `源码里找不到 ${marker}`)
  return text.slice(start, start + 4000)
}

/** 从 marker 里的 `{` 开始按花括号配对截出函数体，避免把邻近函数带进来。 */
function functionBody(text, marker) {
  const start = text.indexOf(marker)
  assert.notEqual(start, -1, `源码里找不到 ${marker}`)
  const open = text.indexOf('{', start)
  let depth = 0
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1
    else if (text[i] === '}') {
      depth -= 1
      if (depth === 0) return text.slice(open, i + 1)
    }
  }
  throw new Error(`${marker} 的函数体没有闭合`)
}

/** 从 marker 里的 `[` 开始，按括号配对截出数组内容，避免把手写数组外的条目带进来。 */
function bracketBody(text, marker) {
  const start = text.indexOf(marker)
  assert.notEqual(start, -1, `源码里找不到 ${marker}`)
  const open = text.indexOf('[', start)
  let depth = 0
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '[') depth += 1
    else if (text[i] === ']') {
      depth -= 1
      if (depth === 0) return text.slice(open, i + 1)
    }
  }
  throw new Error(`${marker} 的数组没有闭合`)
}

function sorted(values) {
  return [...new Set(values)].sort()
}

/** 设置页列出的配色：只取 accentOptions 数组内的 value。 */
function settingsPresets() {
  const section = bracketBody(SETTINGS, 'accentOptions: [')
  return sorted([...section.matchAll(/value: '([a-z]+)'/g)].map((match) => match[1]))
}

/** store 的 setAccent 接受哪些。 */
function storePresets() {
  const body = functionBody(STORE, 'export function setAccent(accent) {')
  return sorted([...body.matchAll(/accent === '([a-z]+)'/g)].map((match) => match[1]))
}

/** storage 写侧与读侧各自的白名单，分别取。 */
function storageWritePresets() {
  const body = functionBody(STORAGE, 'export function saveAccent(accent) {')
  return sorted([...body.matchAll(/accent === '([a-z]+)'/g)].map((match) => match[1]))
}

function storageReadPresets() {
  const body = functionBody(STORAGE, 'export function loadAccent() {')
  return sorted([...body.matchAll(/value === '([a-z]+)'/g)].map((match) => match[1]))
}

test('设置页、store、storage 写读三处的配色白名单完全一致', () => {
  const presets = settingsPresets()
  assert.ok(presets.length >= 10, `设置页配色解析异常：${JSON.stringify(presets)}`)

  assert.deepEqual(storePresets(), presets, 'store.setAccent 的白名单与设置页不一致')
  assert.deepEqual(storageWritePresets(), presets, 'storage.saveAccent 的白名单与设置页不一致')
  assert.deepEqual(storageReadPresets(), presets, 'storage.loadAccent 的白名单与设置页不一致')
})

test('storage 的回落默认值本身也是一个可选的预设', () => {
  // 存储为空或值非法时 loadAccent 回到某个默认值；这个默认值必须是设置页里
  // 真能选中的那一项，否则界面会显示一个列表里根本没有的配色。
  const body = functionBody(STORAGE, 'export function loadAccent() {')
  const fallback = body.match(/return '([a-z]+)'/)?.[1]
  assert.ok(fallback, 'loadAccent 没有可识别的默认值')
  assert.ok(
    settingsPresets().includes(fallback),
    `loadAccent 的默认值 ${fallback} 不在设置页的配色列表里`,
  )
})
