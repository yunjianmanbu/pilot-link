/**
 * 手机端「新建任务」直接落在电脑端的默认工作区。
 *
 * 两件事各自证明：
 *   1. `lib/default-workspace.js` 会把不可用的默认工作区过滤掉（真跑函数，不是匹配源码）；
 *   2. 首页与对话页确实把 store 的默认工作区接到「新建任务」上（源码接线断言，页面无法在此运行）。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { resolveDefaultWorkspace, workspacePathKey } from '../lib/default-workspace.js'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8')

test('默认工作区必须是已打开的工作区之一', () => {
  const roots = ['C:\\Users\\me\\Documents\\Pilot', 'D:/work/site']
  assert.equal(
    resolveDefaultWorkspace(roots, 'C:\\Users\\me\\Documents\\Pilot'),
    'C:\\Users\\me\\Documents\\Pilot'
  )
  // 电脑端与手机端分隔符 / 大小写可能不一致，按同一路径处理。
  assert.equal(
    resolveDefaultWorkspace(roots, 'c:/users/me/documents/pilot'),
    'C:\\Users\\me\\Documents\\Pilot'
  )
  // 目录已被删掉：返回空串，页面回退到项目选择器。
  assert.equal(resolveDefaultWorkspace(roots, 'C:\\Users\\me\\Old'), '')
})

test('旧版电脑端不回传默认工作区时保持空串', () => {
  assert.equal(resolveDefaultWorkspace(['C:\\a'], undefined), '')
  assert.equal(resolveDefaultWorkspace(['C:\\a'], ''), '')
  assert.equal(resolveDefaultWorkspace(['C:\\a'], '   '), '')
  assert.equal(resolveDefaultWorkspace(null, 'C:\\a'), '')
})

test('路径比较只归一化分隔符与大小写，不吞掉不同目录', () => {
  assert.equal(workspacePathKey('C:\\A\\B\\'), 'c:/a/b')
  assert.equal(workspacePathKey('c:/a/b//'), 'c:/a/b')
  assert.notEqual(workspacePathKey('C:/a/b'), workspacePathKey('C:/a/bc'))
})

test('store 存下默认工作区，断开连接时清空', () => {
  const store = read('store/index.js')
  assert.match(store, /defaultWorkspacePath: ''/, 'store 缺少默认工作区字段')
  assert.match(
    store,
    /store\.defaultWorkspacePath = resolveDefaultWorkspace\(store\.roots, data\.defaultWorkspacePath\)/,
    '拿到 workspaces.list 后没有记录默认工作区'
  )
  assert.match(store, /store\.defaultWorkspacePath = ''/, '断开连接时没有清空默认工作区')
})

test('首页「新建任务」直接进新对话，不再要求先选目录', () => {
  const sessions = read('pages/sessions/index.vue')
  const start = sessions.indexOf('async newChat() {')
  assert.notEqual(start, -1, '缺少 newChat')
  const body = sessions.slice(start, sessions.indexOf('\n    },', start))
  assert.match(body, /if \(store\.defaultWorkspacePath\)/, 'newChat 没有优先用默认工作区')
  assert.match(body, /startNewChat\(store\.defaultWorkspacePath\)/, '没有按默认工作区开新任务')
  assert.match(body, /pages\/chat\/index\?new=1/, '没有跳转到新任务页')
  // 选择器只是旧版电脑端的兜底：给它一个明确的注释，别被下次重构又提到前面。
  assert.ok(
    body.indexOf('store.defaultWorkspacePath') < body.indexOf('this.pickerVisible = true'),
    '默认工作区的分支必须在弹选择器之前'
  )
  // 加号里的副标题要写明落点，用户才知道任务会建到哪儿。
  assert.match(sessions, /newTaskHint/, '缺少落点提示')
  assert.match(sessions, /\{ newTaskHint \}/, '落点提示没有接到模板')
})

test('对话页把默认工作区带进新任务并显示在副标题', () => {
  const chat = read('pages/chat/index.vue')
  assert.match(
    chat,
    /startNewChat\(store\.defaultWorkspacePath \|\| ''\)/,
    '新任务页没有带上默认工作区'
  )
  const subtitleStart = chat.indexOf('subtitle() {')
  assert.notEqual(subtitleStart, -1, '缺少 subtitle')
  const subtitle = chat.slice(subtitleStart, chat.indexOf('\n    },', subtitleStart))
  assert.match(subtitle, /store\.newChat\?\.cwd/, '新对话副标题没有显示落点')
})

test('英文词典覆盖新增的落点提示', () => {
  const en = read('lib/locale-en.js')
  assert.match(en, /"在「\{v1\}」新建":/, '英文词典缺少落点提示')
})
