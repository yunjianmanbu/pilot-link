/**
 * 首页工作区分组收起状态的落库回环。
 *
 * 判据与 test/persist-roundtrip.test.mjs 一致：
 * 1. 写入后断言 uni storage 里的**原始字符串**真的带上了这个 key（不是只改了内存）；
 * 2. 换一个全新的模块实例读回（`?boot=N` 冷启动），等价于 App 重启后还收着；
 * 3. 读侧任何异常都退回「全部展开」，不让坏的存储把首页拦下来。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

const disk = new Map()

globalThis.uni = {
  getStorageSync: (key) => (disk.has(key) ? disk.get(key) : ''),
  setStorageSync: (key, value) => {
    disk.set(key, value)
  },
  removeStorageSync: (key) => {
    disk.delete(key)
  }
}

const KEY = 'pilot-app.collapsed-groups.v1'
let bootSeq = 0

/** 每次调用都拿一个全新的模块实例：模块级状态回到初始值，等价冷启动。 */
function reboot() {
  bootSeq += 1
  return import(`../lib/collapse-state.js?boot=${bootSeq}`)
}

function rawBytes() {
  return disk.has(KEY) ? String(disk.get(KEY)) : ''
}

test('收起一个工作区后落盘，换新模块实例仍能读回', async () => {
  disk.clear()
  const mod = await reboot()
  assert.deepEqual(mod.loadCollapsedGroups(), [], '首次启动应当全部展开')

  const next = mod.saveCollapsedGroups(mod.toggleCollapsedGroup([], 'E:\\code\\app'))
  assert.deepEqual(next, ['E:\\code\\app'])

  // 1) 磁盘字节：原始字符串里必须真的出现这个 key。
  const raw = rawBytes()
  assert.ok(raw.includes('E:\\\\code\\\\app'), `存储里没有这个 key：${raw}`)
  assert.equal(JSON.parse(raw).v, 1, '版本号应当写进存储')

  // 2) 冷启动读回。
  const booted = await reboot()
  assert.deepEqual(booted.loadCollapsedGroups(), ['E:\\code\\app'])
})

test('再点一次就从收起列表里去掉，并同步写回存储', async () => {
  disk.clear()
  const mod = await reboot()
  mod.saveCollapsedGroups(mod.toggleCollapsedGroup([], 'proj-a'))

  const next = mod.saveCollapsedGroups(mod.toggleCollapsedGroup(mod.loadCollapsedGroups(), 'proj-a'))
  assert.deepEqual(next, [], '同一个 key 点第二次应恢复展开')
  assert.deepEqual(JSON.parse(rawBytes()).keys, [])
  assert.deepEqual((await reboot()).loadCollapsedGroups(), [])
})

test('多个工作区各记各的，顺序稳定且去重', async () => {
  disk.clear()
  const mod = await reboot()
  let keys = mod.toggleCollapsedGroup([], 'b')
  keys = mod.toggleCollapsedGroup(keys, 'a')
  keys = mod.toggleCollapsedGroup(keys, 'b')
  keys = mod.toggleCollapsedGroup(keys, 'c')
  mod.saveCollapsedGroups(keys)
  assert.deepEqual((await reboot()).loadCollapsedGroups(), ['a', 'c'])
})

test('切换返回新数组，不改入参', async () => {
  const mod = await reboot()
  const before = ['x']
  const after = mod.toggleCollapsedGroup(before, 'y')
  assert.deepEqual(before, ['x'])
  assert.deepEqual(after, ['x', 'y'])
  // 空 key 不参与（分组 key 缺失时不该往存储里塞空串）。
  assert.deepEqual(mod.toggleCollapsedGroup(['x'], ''), ['x'])
  assert.deepEqual(mod.toggleCollapsedGroup(null, 'k'), ['k'])
})

test('存储损坏 / 版本不符 / 形状不对时退回全部展开，不抛错', async () => {
  const mod = await reboot()

  disk.set(KEY, '{not json')
  assert.deepEqual(mod.loadCollapsedGroups(), [])

  disk.set(KEY, JSON.stringify({ v: 2, keys: ['a'] }))
  assert.deepEqual(mod.loadCollapsedGroups(), [], '版本不符按没有记录处理')

  disk.set(KEY, JSON.stringify({ v: 1, keys: 'a' }))
  assert.deepEqual(mod.loadCollapsedGroups(), [])

  disk.set(KEY, JSON.stringify({ v: 1, keys: ['a', 'a', '', null, '  b  '] }))
  assert.deepEqual(mod.loadCollapsedGroups(), ['a', 'b'], '去重、去空、去空白')

  disk.delete(KEY)
  assert.deepEqual(mod.loadCollapsedGroups(), [])
})

test('一条都没收起时也写盘，等于明确记下「全部展开」', async () => {
  disk.clear()
  const mod = await reboot()
  mod.saveCollapsedGroups([])
  assert.deepEqual(JSON.parse(rawBytes()), { v: 1, keys: [] })
  assert.deepEqual((await reboot()).loadCollapsedGroups(), [])
})

test('没有 uni storage 时只影响记忆，调用不抛错', async () => {
  const mod = await reboot()
  const saved = globalThis.uni
  delete globalThis.uni
  try {
    assert.deepEqual(mod.loadCollapsedGroups(), [])
    assert.deepEqual(mod.saveCollapsedGroups(['a']), ['a'])
  } finally {
    globalThis.uni = saved
  }
})
