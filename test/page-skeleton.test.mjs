import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8')

const appVue = read('App.vue')
const design = read('DESIGN.md')
const knowledge = read('pages/knowledge/index.vue')
const tasks = read('pages/tasks/index.vue')

const SKELETON_CLASSES = [
  'page-topbar',
  'page-topbar-titles',
  'page-topbar-title',
  'page-topbar-subtitle',
  'page-search',
  'page-search-icon',
  'page-search-input',
  'page-search-placeholder',
  'page-search-clear',
  'page-notice',
  'page-notice-text',
  'page-empty',
  'page-empty-title',
  'page-empty-hint'
]

const templateOf = (vue) => vue.slice(0, vue.indexOf('<script'))
const styleOf = (vue) => {
  const start = vue.indexOf('<style>')
  return vue.slice(start, vue.indexOf('</style>', start))
}
const selectorBlock = (css, selector) => {
  const start = css.indexOf(`\n${selector} {`)
  if (start === -1) return ''
  return css.slice(start, css.indexOf('}', start) + 1)
}

test('App.vue 定义全部页面骨架公共类', () => {
  for (const name of SKELETON_CLASSES) {
    const block = selectorBlock(appVue, `.${name}`)
    assert.notEqual(block, '', `App.vue 缺少 .${name}`)
  }
  const errorBlock = selectorBlock(appVue, '.page-notice.is-error')
  assert.ok(errorBlock.includes('--stop-soft'), '错误条要用 --stop-soft 底')
})

test('页面骨架的字号全部走 --font-scale 的 rpx 写法', () => {
  const start = appVue.indexOf('.page-topbar {')
  const end = appVue.indexOf('.btn {', start)
  assert.ok(start !== -1 && end > start, '找不到 App.vue 的页面骨架块')
  const block = appVue.slice(start, end)
  const sizes = [...block.matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1].trim())
  assert.ok(sizes.length >= 6, `页面骨架块里的字号声明太少：${sizes.length}`)
  for (const size of sizes) {
    assert.match(size, /^calc\(\d+rpx \* var\(--font-scale\)\)$/, `字号必须用 rpx 缩放写法：${size}`)
  }
})

test('页头骨架不写死高度，间隔与触摸行高由页面 padding 决定', () => {
  const block = selectorBlock(appVue, '.page-topbar')
  assert.ok(block.includes('display: flex'))
  assert.ok(block.includes('align-items: center'))
  assert.ok(block.includes('gap: 12rpx'))
  assert.ok(block.includes('flex-shrink: 0'))
  assert.doesNotMatch(block, /height:/)
})

test('knowledge 页头、搜索、提示条、空态都用公共类', () => {
  const template = templateOf(knowledge)
  for (const name of [
    'page-topbar',
    'page-topbar-titles',
    'page-topbar-title',
    'page-topbar-subtitle',
    'page-search',
    'page-search-icon',
    'page-search-input',
    'page-search-placeholder',
    'page-search-clear',
    'page-notice-text',
    'page-notice is-error',
    'page-empty',
    'page-empty-title',
    'page-empty-hint'
  ]) {
    assert.ok(template.includes(name), `knowledge 模板缺少 ${name}`)
  }
})

test('knowledge 的旧私有类已经清零，样式区不再定义公共类', () => {
  const all = knowledge
  for (const legacy of ['kn-titles', 'kn-title"', 'kn-subtitle', 'kn-banner', 'kn-error', 'kn-empty', 'kn-search', 'kn-placeholder']) {
    assert.ok(!all.includes(legacy), `knowledge 仍残留旧类：${legacy}`)
  }
  const style = styleOf(knowledge)
  assert.doesNotMatch(style, /^\.page-(topbar|search|notice|empty)/m, 'knowledge 样式区不应重定义公共类')
})

test('knowledge 的 .kn-topbar 只保留间距差异', () => {
  const block = selectorBlock(styleOf(knowledge), '.kn-topbar')
  assert.ok(block.includes('padding:'))
  assert.doesNotMatch(block, /display:\s*flex/)
})

test('tasks 页头与空态都用公共类，渲染失败兜底页保持私有 .page-error', () => {
  const template = templateOf(tasks)
  for (const name of [
    'page-topbar',
    'page-topbar-titles',
    'page-topbar-title',
    'page-empty',
    'page-empty-title',
    'page-empty-hint'
  ]) {
    assert.ok(template.includes(name), `tasks 模板缺少 ${name}`)
  }
  for (const legacy of ['tasks-nav-title', 'tasks-empty']) {
    assert.ok(!template.includes(legacy), `tasks 模板仍残留旧类：${legacy}`)
  }
  assert.ok(template.includes('class="page-error"'), '渲染失败兜底页必须保留 .page-error')
  assert.ok(selectorBlock(styleOf(tasks), '.page-error') !== '', 'tasks 样式区应保留 .page-error 定义')
})

test('tasks 页脚提示用私有 .tasks-foot-hint，不复用空态样式', () => {
  const template = templateOf(tasks)
  assert.ok(template.includes('tasks-foot-hint'))
  const style = styleOf(tasks)
  assert.ok(selectorBlock(style, '.tasks-foot-hint') !== '')
  assert.equal(selectorBlock(style, '.page-empty-hint'), '', 'tasks 样式区不应重定义公共类')
})

test('DESIGN.md 有页面骨架一节并列出公共类', () => {
  const start = design.indexOf('## 9. 页面骨架')
  assert.notEqual(start, -1, 'DESIGN.md 缺少「## 9. 页面骨架」')
  const section = design.slice(start)
  for (const name of SKELETON_CLASSES) {
    assert.ok(section.includes(name), `页面骨架一节没有列出 .${name}`)
  }
  assert.ok(section.includes('.page-notice.is-error'), '规范要写明错误条用 .page-notice.is-error')
  assert.ok(section.includes('page-skeleton.test.mjs'), '规范要指向本测试文件')
})
