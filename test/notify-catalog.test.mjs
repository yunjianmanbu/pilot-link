import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import {
  notifyEventHint,
  notifyEventLabel,
  notifyEventTexts
} from '../lib/notify-catalog.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 电脑端下发的目录形状（`pilot/src/shared/notify-events.ts` 的 NotifyEventDef）。
 * 这里照着抄一份，是为了在手机端断言「中文模式绝不出现英文文案」——真实目录由
 * 桌面端的 companion-reflect-notify 测试守。
 */
const entry = {
  id: 'run.failed',
  priority: 1,
  defaultOn: true,
  zh: '运行失败',
  en: 'Run failed',
  zhHint: '任务中途报错或没能跑完时发信，是唯一必须知道的告警。',
  enHint: 'Sent when a run errors out or cannot finish. The one alert you should keep on.'
}

test('中文模式取 zh 文案，不下发英文', () => {
  assert.equal(notifyEventLabel(entry, 'zh-CN'), '运行失败')
  assert.match(notifyEventHint(entry, 'zh-CN'), /^任务中途报错/)
  assert.doesNotMatch(notifyEventLabel(entry, 'zh-CN'), /[A-Za-z]/)
})

test('英文模式取 en 文案', () => {
  assert.equal(notifyEventLabel(entry, 'en'), 'Run failed')
  assert.match(notifyEventHint(entry, 'en'), /^Sent when a run errors out/)
})

test('目录里没有 label 字段时不会退回英文事件 id', () => {
  // 曾经的写法读 entry.label，目录里没有这个字段，于是整列显示成 run.failed。
  const texts = notifyEventTexts(entry, 'zh-CN')
  assert.equal(texts.label, '运行失败')
  assert.notEqual(texts.label, 'run.failed')
  assert.ok(texts.hint.length > 0, '中文模式下说明文字不能为空')
})

test('缺 zh 时按语言优先级回落，最后才是事件 id', () => {
  const onlyEn = { id: 'run.failed', en: 'Run failed', enHint: 'Sent at the end.' }
  assert.equal(notifyEventLabel(onlyEn, 'zh-CN'), 'Run failed')
  assert.equal(notifyEventLabel(onlyEn, 'en'), 'Run failed')
  assert.equal(notifyEventLabel({ id: 'run.failed' }, 'zh-CN'), 'run.failed')
  assert.equal(notifyEventHint({ id: 'run.failed' }, 'zh-CN'), '')
})

test('老版本电脑端下发 label/hint 时仍然认', () => {
  assert.equal(notifyEventLabel({ id: 'x', label: '旧事件' }, 'zh-CN'), '旧事件')
  assert.equal(notifyEventHint({ id: 'x', hint: '旧说明' }, 'zh-CN'), '旧说明')
})

test('空值不抛错', () => {
  assert.equal(notifyEventLabel(null, 'zh-CN'), '')
  assert.equal(notifyEventHint(undefined, 'en'), '')
  assert.deepEqual(notifyEventTexts(null, 'en'), { label: '', hint: '' })
})

test('通知面板走 notify-catalog 挑文案，不再直接读 entry.label', () => {
  const panel = readFileSync(join(ROOT, 'components/notify-panel/notify-panel.vue'), 'utf8')
  assert.match(panel, /from '\.\.\/\.\.\/lib\/notify-catalog\.js'/)
  assert.match(panel, /notifyEventLabel\(entry, getLocale\(\)\)/)
  assert.match(panel, /notifyEventHint\(entry, getLocale\(\)\)/)
  assert.doesNotMatch(panel, /entry\?\.label \|\| entry\?\.id/)
})
