/**
 * 手机端显示的工作区名必须和电脑端一致。
 *
 * 电脑端侧栏显示的是工作区记录里的 name（应用工作区是应用中文名，如「储值台账」），
 * 目录末段只是 `ledger` 这类 id。手机端曾经只按 cwd 的末段取名，于是同一个工作区
 * 在电脑上是中文名、在 App 上是英文目录名。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { projectName } from '../lib/format.js'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8')

test('会话工作区名优先取电脑端给的 workspaceName', () => {
  assert.equal(
    projectName({ cwd: 'E:/code/apps/ledger', workspaceName: '储值台账' }),
    '储值台账',
  )
})

test('没有 workspaceName 时退回 project，再退回目录末段', () => {
  assert.equal(projectName({ cwd: 'E:/code/apps/ledger', project: '储值台账' }), '储值台账')
  assert.equal(projectName({ cwd: 'E:\\code\\apps\\ledger' }), 'ledger')
  assert.equal(projectName({}), '未分组')
})

test('store 记录「路径 → 电脑端显示名」，并对外提供 workspaceNameOf', () => {
  const store = read('store/index.js')
  assert.match(store, /workspaceNames: \{\}/)
  assert.match(store, /function applyWorkspaceList\(workspaces\)/)
  assert.match(store, /export function workspaceNameOf\(path\)/)
  // 主列表与工作区刷新两条链路都要写入映射，否则先打开哪个页决定标题对不对。
  const calls = store.match(/applyWorkspaceList\(data\??\.workspaces\)/g) || []
  assert.equal(calls.length, 2)
})

test('断网冷启动读的会话缓存里也带着电脑端工作区名', () => {
  const storage = read('lib/storage.js')
  assert.match(storage, /workspaceName: String\(session\.workspaceName \|\| ''\)/)
})

test('会话缓存同时带上「路径 → 电脑端名称」，冷启动后仍能用中文名', () => {
  const storage = read('lib/storage.js')
  assert.match(storage, /workspaceNames: pickWorkspaceNames\(workspaceNames\)/)
  assert.match(storage, /workspaceNames:\s*\n\s*value\.workspaceNames && typeof value\.workspaceNames === 'object'/)
  const store = read('store/index.js')
  // 保存与恢复两头都要有，只存不读等于冷启动即丢。
  assert.match(
    store,
    /saveSessionsCache\(store\.pairing\.deviceId, store\.sessions, store\.roots, store\.workspaceNames\)/,
  )
  assert.match(store, /store\.workspaceNames = cached\.workspaceNames/)
})

test('定时任务分组也先问电脑端名称', () => {
  const overview = read('lib/scheduled-overview.js')
  // 会话已被删时仍有路径可查，组里要带出去，页面才能问出中文名。
  assert.match(
    overview,
    /const workspacePath = String\(\s*session\?\.parentWorkspacePath \|\| session\?\.workspacePath/
  )
  assert.match(overview, /^\s*workspacePath,$/m)
  const tasks = read('pages/tasks/index.vue')
  assert.match(tasks, /project: group\.missing \? '' : workspaceNameOf\(group\.workspacePath\) \|\| group\.project/)
  const sessions = read('pages/sessions/index.vue')
  assert.match(sessions, /project: workspaceNameOf\(group\.workspacePath\) \|\| group\.project/)
})

test('模块自检副标题也先问电脑端名称', () => {
  const panel = read('components/module-check-panel/module-check-panel.vue')
  assert.match(panel, /const named = workspaceNameOf\(path\)/)
})

test('会话记录页的项目名先问电脑端名称，再退回目录末段', () => {
  const knowledge = read('pages/knowledge/index.vue')
  assert.match(knowledge, /this\.session\?\.workspaceName \|\| store\.currentSession\?\.workspaceName/)
  assert.match(knowledge, /const known = workspaceNameOf\(this\.projectPath\)/)
  assert.match(knowledge, /^\s*workspaceNameOf$/m)
})

test('会话列表标题、新建提示与聊天页副标题都先问电脑端名称', () => {
  const sessions = read('pages/sessions/index.vue')
  assert.match(sessions, /group\.name = workspaceNameOf\(group\.cwd\) \|\| group\.name/)
  assert.match(sessions, /workspaceNameOf\(path\) \|\| projectName\(\{ cwd: path \}\)/)
  const chat = read('pages/chat/index.vue')
  assert.match(
    chat,
    /workspaceName \|\| workspaceNameOf\(cwd\) \|\| projectName\(\{ cwd \}\)/,
  )
})

test('参照项目列表也会拿电脑端名称，不只依赖返回的 name 字段', () => {
  const chat = read('pages/chat/index.vue')
  const from = chat.indexOf('this.refProjects = ')
  assert.ok(from > 0, '找不到参照项目列表的构造处')
  const block = chat.slice(from, from + 600)
  assert.match(block, /String\(workspace\.name \|\| ''\)\.trim\(\) \|\|/)
  assert.match(block, /workspaceNameOf\(workspace\.path\) \|\|/)
  // 映射表要排在目录末段前面，否则永远是英文。
  assert.ok(
    block.indexOf('workspaceNameOf(workspace.path)') < block.indexOf('split('),
  )
})

test('会话自带的工作区名会补进「路径 → 名称」映射', () => {
  const store = read('store/index.js')
  assert.match(store, /function rememberWorkspaceNames\(rows\)/)
  assert.match(store, /rememberWorkspaceNames\(rows\)/)
  // 会话列表刷新后要把新名字一起写盘，否则断网冷启动又退回英文。
  const refresh = store.slice(store.indexOf('rememberWorkspaceNames(rows)'))
  assert.match(refresh.slice(0, 400), /cacheSessions\(\)/)
  // workspaces.list 只覆盖它列出的目录，整体替换会把刚补的名字冲掉。
  assert.match(store, /store\.workspaceNames = \{ \.\.\.store\.workspaceNames, \.\.\.names \}/)
})

test('会话缓存版本号跟着字段走，没有 workspaceName 的旧缓存作废', () => {
  const storage = read('lib/storage.js')
  assert.match(storage, /const SESSIONS_CACHE_VERSION = 2/)
})
