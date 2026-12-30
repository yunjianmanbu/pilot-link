/**
 * 移动端给已配对电脑改连接名称：本地名称优先于电脑自报名、上限 40 字、
 * 改名只写本机配对不改电脑端，设置页有入口、会话页切换列表同一口径。
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8')

const storage = new Map()
globalThis.uni = {
  getStorageSync: (key) => (storage.has(key) ? storage.get(key) : ''),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: (key) => storage.delete(key)
}

const {
  PAIRING_ALIAS_MAX,
  normalizePairingAlias,
  pairingLabel,
  normalizePairing,
  normalizePairingCollection,
  savePairing,
  loadPairing
} = await import('../lib/storage.js')

const storeSource = read('store/index.js')
const settings = read('pages/settings/index.vue')
const sessions = read('pages/sessions/index.vue')
const locale = read('lib/locale-en.js')
const PAIRINGS_KEY = 'pilot-app.pairings.v2'

function pairing(overrides = {}) {
  return {
    v: 1,
    relayUrl: 'wss://relay.example/ws',
    deviceId: 'device-a',
    deviceName: '电脑 A',
    phoneId: 'phone-1',
    phoneName: '手机',
    token: 't'.repeat(32),
    keys: { pcToPhone: 'p'.repeat(43), phoneToPc: 'q'.repeat(43) },
    outSeq: 1,
    inSeq: 1,
    pairedAt: 1,
    lastActiveAt: 1,
    ...overrides
  }
}

test('本地名称：去首尾空白、超过 40 字截断，非字符串当没改过', () => {
  assert.equal(PAIRING_ALIAS_MAX, 40)
  assert.equal(normalizePairingAlias('  主力机  '), '主力机')
  assert.equal(normalizePairingAlias('长'.repeat(60)).length, 40)
  assert.equal(normalizePairingAlias(undefined), '')
  assert.equal(normalizePairingAlias(123), '')
})

test('显示名优先本地名称，其次电脑自报的名字，最后兜底文案', () => {
  assert.equal(pairingLabel(pairing({ deviceName: '办公室 iMac', alias: '主力机' }), '未命名电脑'), '主力机')
  assert.equal(pairingLabel(pairing({ deviceName: '办公室 iMac', alias: '' }), '未命名电脑'), '办公室 iMac')
  assert.equal(pairingLabel(pairing({ deviceName: '', alias: '' }), '未命名电脑'), '未命名电脑')
  assert.equal(pairingLabel(null, '未命名电脑'), '未命名电脑')
})

test('旧数据没有 alias 字段：读回来是空串，改名不覆盖电脑自报的 deviceName', () => {
  const legacy = normalizePairing(pairing())
  assert.equal(legacy.alias, '')
  assert.equal(legacy.deviceName, '电脑 A')
  const collection = normalizePairingCollection({ activeId: 'device-a', items: [pairing({ alias: ' 主力机 ' })] })
  assert.equal(collection.items[0].alias, '主力机')
  assert.equal(collection.items[0].deviceName, '电脑 A')
})

test('改名落盘：写回 alias，不影响 token、收发序号与当前激活电脑', () => {
  storage.clear()
  assert.equal(savePairing(pairing()), true)
  assert.equal(savePairing(pairing({ deviceId: 'device-b', deviceName: '书房电脑' })), true)
  assert.equal(savePairing({ ...loadPairing(), alias: '主力机' }), true)
  assert.ok(String(storage.get(PAIRINGS_KEY)).includes('主力机'))
  const active = loadPairing()
  assert.equal(active.deviceId, 'device-a')
  assert.equal(active.alias, '主力机')
  assert.equal(active.token, 't'.repeat(32))
  assert.equal(active.outSeq, 1)
  assert.equal(active.inSeq, 1)
  const other = normalizePairingCollection(JSON.parse(storage.get(PAIRINGS_KEY))).items
    .find((item) => item.deviceId === 'device-b')
  assert.equal(other.alias, '', '改一台电脑的名字不能动到另一台')
})

test('store：renameDevice 只写本机配对，连接中、重连、切换都优先用本地名称', () => {
  const start = storeSource.indexOf('export function renameDevice(')
  assert.notEqual(start, -1, 'store 缺少 renameDevice')
  const body = storeSource.slice(start, storeSource.indexOf('\nexport function ', start + 10))
  assert.match(body, /normalizePairingAlias\(name\)/)
  assert.match(body, /savePairing\(/)
  assert.doesNotMatch(body, /request\(|client\./, '改名不该发给电脑端')
  assert.match(storeSource, /store\.deviceName = pairingLabel\(pairing, t\("我的电脑"\)\)/)
  assert.match(storeSource, /store\.pairing\?\.alias \|\| frame\.deviceName/)
  assert.match(storeSource, /!store\.pairing\?\.alias/)
  assert.match(storeSource, /pairingLabel\(next, t\('另一台电脑'\)\)/)
})

test('设置页：已配对电脑每行有改名入口，弹层留空即恢复电脑自报名', () => {
  const rowStart = settings.indexOf('id="settings-devices"')
  assert.notEqual(rowStart, -1, '设置页缺少已配对电脑卡片')
  const row = settings.slice(rowStart, settings.indexOf('可以同时连接多台电脑', rowStart))
  assert.match(row, /deviceLabel\(item\)/, '列表要显示本地改过的名称')
  assert.match(row, /@click="startDeviceRename\(item\)"/)
  assert.match(settings, /<app-sheet[\s\S]{0,400}修改连接名称/)
  const methodStart = settings.indexOf('submitDeviceRename()')
  assert.notEqual(methodStart, -1, '设置页缺少 submitDeviceRename')
  const method = settings.slice(methodStart, methodStart + 900)
  assert.match(method, /renameDevice\(target\.deviceId, this\.renameValue\)/)
  assert.match(settings, /import \{[^}]*\brenameDevice\b[^}]*\} from '\.\.\/\.\.\/store\/index\.js'/)
})

test('会话页：设备切换列表也用统一显示名', () => {
  assert.match(sessions, /pairingLabel\(item, t\('未命名电脑'\)\)/)
  assert.match(sessions, /import \{ pairingLabel \} from '\.\.\/\.\.\/lib\/storage\.js'/)
  assert.match(sessions, /store\.deviceName \|\| pairingLabel\(store\.pairing, t\("我的电脑"\)\)/)
})

// 模板里只能用组件自己的方法：把从模块 import 的函数直接写进模板，编译后取到的是 undefined，
// 设备名整行渲染成空白、切换列表里两台电脑长得一模一样（1.5.9 线上即如此）。
test('会话页：模板只调组件方法，非当前那台始终留「切换」入口', () => {
  const template = sessions.slice(
    sessions.indexOf('<template>'),
    sessions.indexOf('<script')
  )
  assert.match(template, /\{\{ deviceLabel\(item\) \}\}/, '设备名要调组件的 deviceLabel 方法')
  assert.doesNotMatch(template, /pairingLabel\(/, '模板里不能直接调 import 进来的 pairingLabel')
  assert.match(sessions, /\n    deviceLabel\(item\) \{\n      return pairingLabel\(item, t\('未命名电脑'\)\)/)
  const methods = sessions.slice(sessions.indexOf('\n  methods: {'))
  assert.match(methods, /\n    scheduleKindLabel,/, '定时任务标签也要挂进 methods')
  assert.match(methods, /\n    scheduleTimeText,/, '下次执行时间也要挂进 methods')
  const rowStart = template.indexOf('class="device-row"')
  const rowEnd = template.indexOf('</scroll-view>', rowStart)
  const row = template.slice(rowStart, rowEnd)
  assert.match(row, /isDeviceConnected\(item\.deviceId\)[\s\S]{0,160}已连接/, '连着的电脑要标出已连接')
  assert.match(row, /class="device-switch">{{ t\('切换'\) }}/, '非当前那台要有可点的切换入口')
  assert.doesNotMatch(row, /v-else[^-]*class="device-switch"/, '切换入口不能被已连接状态顶掉')
  assert.match(sessions, /return `calc\(\$\{rows\} \* \(51rpx \+ 76rpx \* var\(--font-scale, 1\)\)\)`/, '列表高度要按行实际高度算，否则溢出到底部按钮上')
})

test('设置页：模板里同样只调组件方法', () => {
  const template = settings.slice(0, settings.indexOf('<script'))
  assert.doesNotMatch(template, /pairingLabel\(/, '模板里不能直接调 import 进来的 pairingLabel')
  assert.match(template, /store\.deviceName \|\| deviceLabel\(store\.pairing, '—'\)/)
})

test('英文词典补齐改名字串', () => {
  for (const key of [
    '修改连接名称',
    '只改这台手机上的显示名称；留空恢复电脑自报的名称',
    '输入连接名称',
    '已改名为 {v1}',
    '已恢复显示 {v1}'
  ]) {
    assert.ok(locale.includes(`"${key}"`), `locale-en.js 缺少译文：${key}`)
  }
})
