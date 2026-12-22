import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { isDesktopOnlyNotice } from '../lib/notice-filter.js'

const storeSource = readFileSync(new URL('../store/index.js', import.meta.url), 'utf8')

test('步数延展提示带 desktopOnly 标记时手机端不弹吐司', () => {
  const start = storeSource.indexOf("case 'notice':")
  assert.notEqual(start, -1, 'store 缺少 notice 分支')
  const body = storeSource.slice(start, start + 1200)
  assert.match(body, /if \(isDesktopOnlyNotice\(event\)\) break/, 'notice 分支没有跳过仅电脑端提示')
  assert.match(body, /toast\(/, '普通 notice 仍然要弹吐司')
})

test('旧电脑端没带 desktopOnly 标记的步数延展提示，手机端同样不弹', () => {
  assert.equal(
    isDesktopOnlyNotice({
      type: 'notice',
      level: 'info',
      message: '步数预算自动延展到 296/1200 步（接近原上限，且这次运行仍在推进）。',
    }),
    true,
  )
  assert.equal(isDesktopOnlyNotice({ type: 'notice', message: '步数预算自动延展到 12/20 步' }), true)
  assert.equal(isDesktopOnlyNotice({ type: 'notice', desktopOnly: true, message: '其他提示' }), true)
})

test('普通 notice 不受过滤影响', () => {
  assert.equal(isDesktopOnlyNotice({ type: 'notice', level: 'warn', message: '其他提示' }), false)
  assert.equal(isDesktopOnlyNotice({ type: 'notice', message: '' }), false)
  assert.equal(isDesktopOnlyNotice(null), false)
})
