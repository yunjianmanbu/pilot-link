import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8')

const chat = read('pages/chat/index.vue')
const store = read('store/index.js')

/** 取某个选择器的规则块（第一个 `{` 到配对的 `}` 之前，够用的简化版）。 */
function block(source, selector) {
  const start = source.indexOf(`\n${selector} {`)
  assert.notEqual(start, -1, `缺少 ${selector}`)
  return source.slice(start, source.indexOf('\n}', start))
}

test('聊天页不允许内容溢出一屏：待办再长也只在面板内部滚动', () => {
  const page = block(chat, '.chat-page')
  assert.match(page, /overflow:\s*hidden/, '.chat-page 需要 overflow: hidden 兜底')

  // 输入框上方的面板要先被 dock 收进一屏，而不是各自无限增高。
  const dock = block(chat, '.dock')
  assert.match(dock, /overflow-y:\s*auto/, '.dock 需要纵向滚动')
  assert.match(dock, /min-height:\s*0/, '.dock 需要 min-height: 0 才能在 flex 列里收缩')

  const html = chat.slice(0, chat.indexOf('<script'))
  assert.match(html, /<view class="dock">/, '面板没有包进 .dock')
  assert.match(
    html,
    /<view v-if="plan" class="todo-panel plan-panel">[\s\S]*<div class="composer"|<view v-if="plan" class="todo-panel plan-panel">[\s\S]*<view class="composer">/,
    '面板应该位于 .dock 内、输入框之前'
  )
})

test('待办面板本身有高度上限，单块面板不会吃掉整屏', () => {
  const panel = block(chat, '.todo-panel')
  assert.match(panel, /display:\s*flex/, '.todo-panel 需要 flex 列，标题行不参与滚动')
  assert.match(panel, /overflow:\s*hidden/, '.todo-panel 需要裁掉超出的圆角内容')
})

test('H5 画布底色跟随页面实际主题，不再按系统深浅写死', () => {
  // 系统深色 + App 内浅色时，页面内容超出一屏若露出 body 的写死底色就是一块黑色空缺。
  assert.match(store, /function syncWebCanvasColor/, '缺少 syncWebCanvasColor')
  assert.match(store, /syncWebCanvasColor\(background\)/, 'applySystemBars 没有调用 syncWebCanvasColor')
  const fn = store.slice(store.indexOf('function syncWebCanvasColor'))
  const body = fn.slice(0, fn.indexOf('\n}\n'))
  assert.match(body, /getComputedStyle\(active\)/, '应读当前页面（栈顶 .page）的实际样式')
  assert.match(body, /computed\.backgroundColor/, '应以实际刷上的 backgroundColor 为准')
  // 根类不止 .page（进化页/启动页/任务类页/网页预览各另一个），所以要按主题
  // 模块导出的 PAGE_ROOT_SELECTORS 批量取，不能写死单类；但仍然必须挑栈顶可见页。
  assert.match(
    body,
    /querySelectorAll\(PAGE_ROOT_SELECTORS\.join\(','\)\)/,
    '应取页面根节点集合，而不是写死单类'
  )
  assert.match(
    read('lib/theme-custom.js'),
    /PAGE_ROOT_SELECTORS = \['\.page'/,
    'PAGE_ROOT_SELECTORS 必须从 .page 开始，聊天等绝大多数页靠它生效'
  )
  assert.match(body, /getBoundingClientRect\(\)/, '隐藏的旧页留在 DOM 里，要按可见性挑出当前页')
  assert.match(body, /getPropertyValue\('--page'\)/, '透明底色时退回 --page 语义 token')
  assert.match(body, /documentElement\.style\.backgroundColor/, '需要写回 <html> 底色')
  assert.match(body, /document\.body\.style\.backgroundColor/, '需要写回 <body> 底色')
})
