import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8')

// 电脑端在默认工作区里新建任务时会建 TASK-* 子文件夹，并在会话上带 parentWorkspacePath。
// 手机端必须按主工作区归组，不能把每个任务目录显示成独立工作区。

test('会话列表按主工作区归组，分组路径与「+」新建落点都用主工作区', () => {
  const sessions = read('pages/sessions/index.vue')
  assert.match(sessions, /const groupPath = String\(session\.parentWorkspacePath \|\| session\.cwd \|\| ''\)/)
  assert.match(sessions, /const key = groupPath \|\| session\.project \|\| t\("未分组"\)/)
  assert.match(sessions, /cwd: groupPath/)
  assert.match(sessions, /if \(!group\.cwd && groupPath\) group\.cwd = groupPath/)
})

test('normalizeSession 保留 parentWorkspacePath，页面才能归组', () => {
  const store = read('store/index.js')
  assert.match(store, /const parentWorkspacePath = String\(session\.parentWorkspacePath \|\| ''\)/)
  assert.match(store, /^    parentWorkspacePath,$/m)
})

test('工作区列表过滤子工作区（TASK-*），不把它们列成独立工作区', () => {
  const store = read('store/index.js')
  assert.match(store, /if \(workspace\?\.parentPath\) continue/)
})

test('同一个会话被列出两次时按 id 去重（旧电脑端仍会重复）', () => {
  const store = read('store/index.js')
  assert.match(store, /const normalized = dedupeSessions\(list\.map\(normalizeSession\)\)/)
  assert.match(store, /function dedupeSessions\(list\)/)
})

test('断网会话缓存保留 parentWorkspacePath，冷启动首屏也不会拆开', () => {
  const storage = read('lib/storage.js')
  assert.match(storage, /parentWorkspacePath: String\(session\.parentWorkspacePath \|\| ''\)/)
})

test('参照项目、自进化与学习策略的工作区下拉不出现任务目录', () => {
  const chat = read('pages/chat/index.vue')
  assert.match(
    chat,
    /\.filter\(\(workspace\) => workspace && typeof workspace\.path === 'string' && !workspace\.parentPath\)/
  )
  const evolution = read('pages/evolution/index.vue')
  assert.match(evolution, /const path = session\.parentWorkspacePath \|\| session\.workspacePath/)
  const learning = read('components/learning-panel/learning-panel.vue')
  assert.match(learning, /const path = session\.parentWorkspacePath \|\| session\.workspacePath/)
})

test('定时任务分组的工作区名优先取主工作区', () => {
  const overview = read('lib/scheduled-overview.js')
  assert.match(overview, /session\?\.parentWorkspacePath \|\| session\?\.workspacePath/)
})
