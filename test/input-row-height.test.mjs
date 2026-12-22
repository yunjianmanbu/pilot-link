// 输入区等高：输入框、内嵌语音键、按住区、发送按钮必须同一个高度。
//
// 为什么值得单测：这四处以前各写各的（输入框 80rpx、发送按钮走 --btn-h-lg），
// 调高时漏一处就错位，而错位只有真机才看得出来。这里钉住「高度只有一个来源」。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = fs.readFileSync(path.join(ROOT, 'pages/chat/index.vue'), 'utf8')

/** 取某个选择器的样式块（到首个顶格的 } 为止）。 */
function blockOf(selector) {
  const start = source.indexOf(`${selector} {`)
  assert.notEqual(start, -1, `缺少 ${selector} 样式块`)
  const end = source.indexOf('\n}', start)
  assert.ok(end > start, `${selector} 样式块没有闭合`)
  return source.slice(start, end)
}

test('输入行声明唯一的高度变量，四块共用', () => {
  const row = blockOf('.input-row')
  assert.match(row, /--input-h:\s*96rpx/, '输入行应声明 --input-h: 96rpx')
  for (const selector of ['.composer-field', '.voice-toggle', '.asr-hold', '.composer-input']) {
    assert.match(blockOf(selector), /height:\s*var\(--input-h/, `${selector} 的高度必须跟 --input-h 走`)
  }
})

test('输入框固定高度：min/max 与 height 同一个值，长指令框内滚动', () => {
  const input = blockOf('.composer-input')
  assert.match(input, /height:\s*var\(--input-h/)
  assert.match(input, /min-height:\s*var\(--input-h/)
  assert.match(input, /max-height:\s*var\(--input-h/)
  assert.match(input, /overflow-y:\s*auto/)
})

test('发送按钮跟输入框等高，不再单独走别的尺度', () => {
  const button = blockOf('.send-btn')
  assert.match(button, /height:\s*var\(--input-h/, '发送按钮应跟输入框等高')
  assert.doesNotMatch(button, /height:\s*var\(--btn-h-lg\)\s*;/, '不应直接写 --btn-h-lg')
})

test('语音键贴在输入框右端内侧，右端圆角与输入框一致', () => {
  const toggle = blockOf('.voice-toggle')
  assert.match(toggle, /position:\s*absolute/)
  assert.match(toggle, /right:\s*0/)
  assert.match(toggle, /border-radius:\s*0 18rpx 18rpx 0/)
})

test('模板注释里的高度与样式一致，不留过期说明', () => {
  assert.match(source, /高度固定 96rpx/, '模板注释应写 96rpx')
  assert.ok(!/高度固定 80rpx/.test(source), '不应残留 80rpx 的说明')
})
