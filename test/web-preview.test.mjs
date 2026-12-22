import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

/**
 * 内置网页预览页：绑定链接的应用（H5 / 网关地址）和会话里的链接都落在这一页。
 *
 * 这一页必须能一键关掉：
 * - App 端：web-view 铺满内容区，页面里画的按钮被它盖住点不到，
 *   所以 ✕ 只能来自原生标题栏（pages.json 的 titleNView.buttons），
 *   点击回调走 onNavigationBarButtonTap。
 * - H5 端：没有原生标题栏，页面里画一个悬浮叉号。
 * 两条路都必须回到 navigateBack（打开预览的那一页），不能 reLaunch 到会话列表。
 */
const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const page = readFileSync(join(root, 'pages', 'web-preview', 'index.vue'), 'utf8')
const pagesJson = readFileSync(join(root, 'pages.json'), 'utf8')

test('预览页 App 端在原生标题栏放右上角 ✕', () => {
  // pages.json 里 web-preview 这一段必须带 titleNView.buttons。
  const start = pagesJson.indexOf('"pages/web-preview/index"')
  assert.ok(start > 0, 'pages.json 里缺 web-preview 页面')
  const section = pagesJson.slice(start, start + 600)
  assert.ok(section.includes('"titleNView"'), '原生标题栏没开，App 端就没有右上角按钮')
  assert.ok(section.includes('"buttons"'), 'titleNView 里没声明按钮')
  assert.ok(section.includes('"float": "right"'), '✕ 要贴在右上角')
  assert.ok(section.includes('"✕"'), '按钮文字应当是叉号')
})

test('预览页接收原生按钮点击并回到上一页', () => {
  assert.ok(page.includes('onNavigationBarButtonTap'), '缺原生标题栏按钮回调，点了没反应')
  assert.ok(/onNavigationBarButtonTap\(\)\s*\{\s*this\.back\(\)/.test(page))
  assert.ok(page.includes('uni.navigateBack'), '关闭要回上一页，不能跳到会话列表')
})

test('H5 端叉号只编进 H5，并且尺寸跟着字号档位走', () => {
  assert.ok(page.includes('<!-- #ifdef H5 -->'), '叉号要按平台条件编译，App 端不能重复出现')
  assert.ok(page.includes('class="preview-close"'))
  assert.ok(page.includes('calc(16px * var(--font-scale))'), '叉号字号要跟着字号档位缩放')
})
