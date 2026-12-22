/**
 * 唯一码直连的回归测试：
 * 1. codePairingPayload 要用到 utf8Encode（曾经漏 import 导致点击「用唯一码连接」直接抛错）；
 * 2. 扫码成功只展示预览，不再自动发起配对（否则二维码还没对准就被拉走）；
 * 3. 粘贴链接的解析仍能还原出预览字段。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const storage = new Map()
globalThis.uni = {
  getStorageSync: (key) => (storage.has(key) ? storage.get(key) : ''),
  setStorageSync: (key, value) => {
    storage.set(key, value)
  },
  removeStorageSync: (key) => {
    storage.delete(key)
  },
  getSystemInfoSync: () => ({ language: 'zh-Hans-CN' })
}

const { codePairingPayload, validatePairingPayload, pairingPayloadFromText } = await import(
  '../lib/pairing.js'
)
const { base64url, utf8Encode } = await import('../lib/bytes.js')

const HERE = path.dirname(fileURLToPath(import.meta.url))
const page = fs.readFileSync(path.join(HERE, '..', 'pages', 'pair', 'index.vue'), 'utf8')

test('唯一码 + 密码能构造出可用的配对载荷', () => {
  const payload = codePairingPayload({ code: '592182378', password: 'ab12-cd' })
  assert.equal(payload.v, 1)
  assert.equal(payload.mode, 'code')
  assert.equal(payload.code, '592182378')
  assert.equal(payload.password, 'AB12CD')
  // 手机端进的是唯一码房间，房间密钥就是唯一码本身（中继对代码房免检 key）。
  assert.equal(payload.room, '592182378')
  assert.equal(payload.roomKey, '592182378')
  assert.equal(payload.relayUrl, 'wss://pilot.medpilot.cc/connector')
  assert.match(payload.secret, /^[A-Za-z0-9_-]{20,}$/, '配对盐应是非空 base64url')
})

test('配对盐是 base64url 且随密码变化', () => {
  const a = codePairingPayload({ code: '592182378', password: 'AAAAAA' })
  const b = codePairingPayload({ code: '592182378', password: 'BBBBBB' })
  assert.match(a.secret, /^[A-Za-z0-9_-]+$/)
  assert.notEqual(a.secret, b.secret)
})

test('扫码只解析出预览，不自动开始配对', () => {
  const scanStart = page.indexOf('scan(')
  assert.ok(scanStart > 0, '配对页缺少 scan 方法')
  const scanBody = page.slice(scanStart, scanStart + 1600)
  assert.ok(scanBody.includes('this.applyLink(text)'), '扫码成功后应解析链接')
  assert.ok(!scanBody.includes('this.confirm('), '扫码后不应自动调用 confirm 发起配对')
})

test('粘贴的配对链接仍能解析成预览字段', () => {
  const raw = {
    v: 1,
    r: 'wss://pilot.medpilot.cc/connector',
    d: 'device0001',
    k: 'k'.repeat(22),
    s: 's'.repeat(22),
    p: 'p'.repeat(86),
    n: 'Desktop',
    x: 'room'.repeat(4),
    h: 'h'.repeat(22)
  }
  const encoded = base64url(utf8Encode(JSON.stringify(raw)))
  assert.deepEqual(validatePairingPayload(raw).room, 'room'.repeat(4))

  const fromLink = pairingPayloadFromText(`https://pilot.medpilot.cc/app/#p=${encoded}`)
  assert.equal(fromLink.deviceId, 'device0001')
  assert.equal(fromLink.deviceName, 'Desktop')
  assert.equal(fromLink.relayUrl, 'wss://pilot.medpilot.cc/connector')
  assert.equal(fromLink.room, 'room'.repeat(4))

  const fromBare = pairingPayloadFromText(encoded)
  assert.equal(fromBare.lookup, 'k'.repeat(22))
})
