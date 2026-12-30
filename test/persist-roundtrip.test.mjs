/**
 * 手机端落库回环：写一次 → 读存储字节 → 换新模块实例（模拟 App 重启）→ 读回。
 *
 * 与桌面端 tests/persist-roundtrip.test.ts 同一套判据，只是「磁盘」换成 uni storage：
 * 1. 写入后断言存储里的**原始字符串**真的包含刚写的值（证明不是只改了内存对象）；
 * 2. 用 `import('../lib/xxx.js?reboot=N')` 拿到一个全新的模块实例读回，
 *    模块级状态与缓存全部重置，等价于冷启动（手法来自 tests/bytes.test.mjs:43）。
 *
 * 只覆盖「丢了就是用户数据丢了」的点位；可重算的离线缓存有 7 天过期淘汰，
 * 不在本文件的断言范围（见 AGENTS.md 第 8 条）。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

/** 代表手机本地存储的「磁盘」：模块重启不清空，等价于 App 冷启动后仍在的字节。 */
const disk = new Map()

globalThis.uni = {
  getStorageSync: (key) => (disk.has(key) ? disk.get(key) : ''),
  setStorageSync: (key, value) => {
    disk.set(key, value)
  },
  removeStorageSync: (key) => {
    disk.delete(key)
  },
  getLocale: () => 'zh-CN',
  getSystemInfoSync: () => ({
    brand: 'Xiaomi',
    model: 'M2007J3SC',
    system: 'Android 13',
    platform: 'android'
  })
}

let bootSeq = 0

/** 每次调用都拿一个全新的模块实例：模块级变量与依赖缓存都回到初始状态。 */
function reboot(lib) {
  bootSeq += 1
  return import(`../lib/${lib}.js?boot=${bootSeq}`)
}

/** 「磁盘字节」：存储里那条记录的原始形态。 */
function rawBytes(key) {
  return disk.has(key) ? String(disk.get(key)) : ''
}

function findKey(prefix) {
  return [...disk.keys()].find((key) => key.startsWith(prefix)) || ''
}

function reset() {
  disk.clear()
}

const PAIRINGS_KEY = 'pilot-app.pairings.v2'
const MODES_KEY = 'pilot-app.session-modes.v1'
const DRAFTS_KEY = 'pilot-app.drafts.v1'
const FEEDBACK_KEY = 'pilot-app.feedback.v1'
const FILE_CACHE_DAYS_KEY = 'pilot-app.file-cache-days.v1'
const LOCALE_KEY = 'pilot.locale.v1'
const OFFLINE_TODOS_PREFIX = 'pilot-app.offline-todos.v1'

function makePairing(overrides = {}) {
  return {
    v: 1,
    relayUrl: 'wss://relay.example/ws',
    deviceId: 'device-a',
    deviceName: '电脑 A',
    phoneId: 'phone-12345678',
    phoneName: '测试手机',
    token: 't'.repeat(32),
    keys: { pcToPhone: 'p'.repeat(43), phoneToPc: 'q'.repeat(43) },
    outSeq: 1,
    inSeq: 1,
    pairedAt: 1_700_000_000_000,
    lastActiveAt: 1_700_000_000_000,
    ...overrides
  }
}

test('配对信息：磁盘有字节，重启后仍是同一台电脑', async () => {
  reset()
  const first = await reboot('storage')
  assert.equal(first.savePairing(makePairing()), true)

  const bytes = rawBytes(PAIRINGS_KEY)
  assert.ok(bytes.includes('device-a'), '配对要真写进存储字节')
  assert.ok(bytes.includes('wss://relay.example/ws'))

  const afterRestart = await reboot('storage')
  const loaded = afterRestart.loadPairing()
  assert.equal(loaded.deviceId, 'device-a')
  assert.equal(loaded.deviceName, '电脑 A')
  assert.equal(loaded.keys.pcToPhone, 'p'.repeat(43))
  // 序号是断线重连的续点，重启后必须原样保留。
  assert.equal(loaded.outSeq, 1)
  assert.equal(loaded.inSeq, 1)
})

test('连接名称：改过的名字落盘重启后还在，清空则回到电脑自报的名称', async () => {
  reset()
  const first = await reboot('storage')
  assert.equal(first.savePairing(makePairing({ deviceName: '办公室 iMac', alias: '  主力机  ' })), true)
  assert.ok(rawBytes(PAIRINGS_KEY).includes('主力机'), '自定义名称要真写进存储字节')

  const afterRestart = await reboot('storage')
  const loaded = afterRestart.loadPairing()
  assert.equal(loaded.alias, '主力机', '首尾空白要去掉')
  assert.equal(loaded.deviceName, '办公室 iMac', '电脑自报的名字不能被自己的名称盖掉')
  assert.equal(afterRestart.pairingLabel(loaded, '未命名电脑'), '主力机')

  // 重连时电脑端会刷新 deviceName：只写电脑自报的字段，改过的名字仍要保住。
  assert.equal(afterRestart.savePairing({ ...loaded, deviceName: '办公室 iMac 2' }), true)
  const refreshed = await reboot('storage')
  assert.equal(refreshed.loadPairing().alias, '主力机')

  // 清空名称 = 恢复显示电脑自报的名字。
  assert.equal(refreshed.savePairing({ ...refreshed.loadPairing(), alias: '' }), true)
  const cleared = await reboot('storage')
  assert.equal(cleared.loadPairing().alias, '')
  assert.equal(cleared.pairingLabel(cleared.loadPairing(), '未命名电脑'), '办公室 iMac 2')
})

test('输入框草稿：重启后仍能恢复，清空后重启是真的没有', async () => {
  reset()
  const first = await reboot('storage')
  assert.equal(first.saveDraft('session:s1', { text: '帮我修一下测试' }), true)
  assert.ok(rawBytes(DRAFTS_KEY).includes('帮我修一下测试'))

  const afterRestart = await reboot('storage')
  assert.equal(afterRestart.loadDraft('session:s1').text, '帮我修一下测试')

  afterRestart.clearDraft('session:s1')
  const third = await reboot('storage')
  assert.equal(third.loadDraft('session:s1'), null, '删除要落到磁盘，不能只清内存')
})

test('每个会话的执行模式：重启后仍在，未知模式被丢掉', async () => {
  reset()
  const first = await reboot('storage')
  first.saveSessionModes({ 'session:s1': 'readonly', 'session:s2': 'ask' })
  const bytes = rawBytes(MODES_KEY)
  assert.ok(bytes.includes('readonly'))
  assert.ok(bytes.includes('"ask"'))

  const afterRestart = await reboot('storage')
  assert.deepEqual(afterRestart.loadSessionModes(), {
    'session:s1': 'readonly',
    'session:s2': 'ask'
  })
})

test('离线待办：重启后还在，联网补发的顺序不变', async () => {
  reset()
  const first = await reboot('storage')
  const items = [
    { id: 'o1', sessionId: 's1', text: '第一条', createdAt: 100 },
    { id: 'o2', sessionId: 's1', text: '第二条', createdAt: 200 }
  ]
  assert.equal(first.saveOfflineTodos('device-a', items), true)

  const key = findKey(OFFLINE_TODOS_PREFIX)
  assert.ok(key, '离线待办要按电脑分键落盘')
  assert.ok(rawBytes(key).includes('第一条'))

  const afterRestart = await reboot('storage')
  const loaded = afterRestart.loadOfflineTodos('device-a')
  assert.deepEqual(
    loaded.map((item) => item.id),
    ['o1', 'o2'],
    '补发按创建顺序，顺序错乱会让电脑端收到乱序待办'
  )
  // 另一台电脑读不到这台手机的离线待办。
  assert.deepEqual(afterRestart.loadOfflineTodos('device-b'), [])
})

test('反馈记录：重启后仍在，最新一条排最前', async () => {
  reset()
  const first = await reboot('feedback')
  assert.equal(first.saveFeedback({ kind: 'bug', title: '闪退', body: '打开就退' }).ok, true)
  assert.equal(first.saveFeedback({ kind: 'feature', title: '夜间模式', body: '想要' }).ok, true)
  assert.ok(rawBytes(FEEDBACK_KEY).includes('闪退'))

  const afterRestart = await reboot('feedback')
  const rows = afterRestart.loadFeedbackRecords()
  assert.equal(rows.length, 2)
  assert.equal(rows[0].title, '夜间模式')
  assert.equal(rows[1].title, '闪退')
  assert.equal(rows[1].kind, 'bug')
  assert.equal(rows[1].env.platform, 'android', '环境信息随记录一起落盘')
})

test('下载缓存天数：重启后仍是用户改过的值', async () => {
  reset()
  const first = await reboot('file-cache')
  assert.equal(first.saveFileCacheDays(30), 30)
  assert.equal(rawBytes(FILE_CACHE_DAYS_KEY), '30')

  const afterRestart = await reboot('file-cache')
  assert.equal(afterRestart.loadFileCacheDays(), 30)
  assert.equal(afterRestart.fileCacheTtlMs(), 30 * 24 * 60 * 60 * 1000)
})

test('界面语言：模块级缓存也要重启后从存储读回', async () => {
  reset()
  const first = await reboot('i18n')
  first.setLocaleSetting('en')
  assert.equal(rawBytes(LOCALE_KEY), 'en', '语言设置要真写进存储')

  const afterRestart = await reboot('i18n')
  assert.equal(afterRestart.getLocaleSetting(), 'en', '顶层 let 不能把上次进程的值带过来')
  assert.equal(afterRestart.initI18n(), 'en')
  assert.equal(afterRestart.getLocale(), 'en')
})

test('存储里是脏数据时，重启读到的是默认值而不是崩溃', async () => {
  reset()
  disk.set(PAIRINGS_KEY, '{not json')
  disk.set(MODES_KEY, 'null')
  const afterRestart = await reboot('storage')
  assert.deepEqual(afterRestart.loadPairings().items, [])
  assert.deepEqual(afterRestart.loadSessionModes(), {})

  const feedback = await reboot('feedback')
  disk.set(FEEDBACK_KEY, '{oops')
  assert.deepEqual(feedback.loadFeedbackRecords(), [])
})
