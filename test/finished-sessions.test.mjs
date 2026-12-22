import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { doneUnreadIds, isDoneUnread } from '../lib/finished-sessions.js'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8')
const storeSource = read('store/index.js')
const pageSource = read('pages/sessions/index.vue')

// 「清空」的边界：只清「已完成待查看」的提醒标记，任务记录、消息和回退点都留着。
// 失败提醒不清——那是要人去处理失败的，顺手清掉等于把问题藏起来。

/** 从 store 里切出某个函数自己的函数体，避免断言命中后面别的函数。 */
function storeFunction(name) {
  const start = storeSource.indexOf(`export function ${name}`)
  assert.ok(start >= 0, `store 缺少 ${name}`)
  const end = storeSource.indexOf('\nexport ', start + 10)
  return storeSource.slice(start, end === -1 ? undefined : end)
}

test('失败提醒不能清，完成提醒才能清', () => {
  assert.equal(isDoneUnread({ status: 'done' }), true)
  assert.equal(isDoneUnread({ status: 'failed' }), false)
  assert.equal(isDoneUnread(null), false)
  assert.equal(isDoneUnread('done'), false)
})

test('doneUnreadIds 按会话顺序挑出可清的 id，跳过已删会话', () => {
  const marks = {
    s1: { status: 'done', at: 3 },
    s2: { status: 'failed', at: 2 },
    s3: { status: 'done', at: 1 },
    gone: { status: 'done', at: 4 }
  }
  const sessions = [{ id: 's1' }, { id: 's2' }, { id: 's3' }]
  assert.deepEqual(doneUnreadIds(marks, sessions), ['s1', 's3'])
  assert.deepEqual(doneUnreadIds(marks, []), [])
  assert.deepEqual(doneUnreadIds(undefined, sessions), [])
  assert.deepEqual(doneUnreadIds(marks, [null, {}, { id: '' }]), [])
})

test('store 只删本地标记：不发删除请求、不动会话列表，清完落盘', () => {
  const body = storeFunction('clearDoneUnread')
  assert.ok(body.includes('doneUnreadIds('), '挑可清 id 没走统一判据')
  assert.ok(body.includes('delete marks['), '没有删掉标记本身')
  assert.ok(body.includes('saveUnreadSessions('), '清完之后没有落盘')
  assert.ok(!body.includes('store.sessions ='), '清空不能动会话列表')
  assert.ok(!body.includes('request('), '清空不能再发电脑端请求')
  assert.ok(
    !storeSource.includes("request('sessions.clearFinished'"),
    '手机端还在发 sessions.clearFinished 删除请求'
  )
  assert.ok(
    !storeSource.includes('export async function clearFinishedSessions'),
    'store 里还留着会删会话的 clearFinishedSessions'
  )
})

test('顶部汇总条才给清空入口，列表底部那条删除入口已经不在', () => {
  assert.ok(pageSource.includes('v-if="doneUnreadCount > 0"'), '没有可清提醒时不该显示入口')
  assert.ok(pageSource.includes('unread-summary-clear'), '缺少顶部汇总条上的清空按钮')
  assert.ok(pageSource.includes('askClearDoneUnread'), '缺少点击入口的处理')
  assert.ok(pageSource.includes('clearDoneVisible'), '缺少二次确认弹窗')
  assert.ok(pageSource.includes('confirmClearDoneUnread'), '确认后没有真正的清空动作')
  assert.ok(
    pageSource.includes("t('只清掉「已完成待查看」的提醒，任务记录、消息和回退点都保留，随时可以点开看。失败提醒不会被清掉。')"),
    '确认文案没有说清只清提醒、不删记录'
  )
  assert.ok(!pageSource.includes('clearFinishedVisible'), '还留着旧的清空已完成弹窗状态')
  assert.ok(!pageSource.includes('finished-clear'), '还留着列表底部那条删除入口')
  assert.ok(!pageSource.includes('finishedSessionIds'), '还留着旧的删除判据')
})
