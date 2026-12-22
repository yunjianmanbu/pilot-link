/**
 * 手机端「分批计划」面板的数据测试。
 *
 * BatchPlan 来自电脑端的 `plan_batches` 工具，手机只负责展示，不推进批次。
 * 这里重点验证三件事：
 * 1. 脏数据与空计划不会让会话页崩掉；
 * 2. 进度口径与桌面端一致（跳过不算完成，运行中单独计数）；
 * 3. `running` 在手机上必须保留 —— 手机看的是正在跑的电脑，
 *    把运行中读成待跑会让人以为计划停住了。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { batchProgress, batchRows, normalizeBatchPlan } from '../lib/batches.js'

const storeSource = readFileSync(new URL('../store/index.js', import.meta.url), 'utf8')
const chatSource = readFileSync(new URL('../pages/chat/index.vue', import.meta.url), 'utf8')

test('空计划统一归一化为 null', () => {
  assert.equal(normalizeBatchPlan(null), null)
  assert.equal(normalizeBatchPlan(undefined), null)
  assert.equal(normalizeBatchPlan({}), null)
  assert.equal(normalizeBatchPlan({ items: [] }), null)
  assert.equal(normalizeBatchPlan({ items: 'oops' }), null)
})

test('批次按顺序归一化，序号从 1 重排', () => {
  const plan = normalizeBatchPlan({
    id: 'p1',
    createdAt: '2026-12-08T02:00:00.000Z',
    autoAdvance: false,
    startOnSettle: true,
    items: [
      { id: 'a', title: '首页', pages: ['Home.vue'], status: 'done' },
      { title: '  详情  ', pages: ['Detail.vue', ''], status: 'running', note: ' 先做详情 ' },
      { id: 'c', title: '列表', status: 'weird' }
    ]
  })
  assert.equal(plan.id, 'p1')
  assert.equal(plan.createdAt, '2026-12-08T02:00:00.000Z')
  assert.equal(plan.autoAdvance, false)
  assert.equal(plan.startOnSettle, true)
  assert.deepEqual(
    plan.items.map((item) => [item.id, item.index, item.title, item.status, item.note]),
    [
      ['a', 1, '首页', 'done', ''],
      ['batch-2', 2, '详情', 'running', '先做详情'],
      ['c', 3, '列表', 'pending', '']
    ]
  )
  assert.deepEqual(plan.items[1].pages, ['Detail.vue'])
})

test('没有标题的条目被丢弃，缺省的 autoAdvance 视为开启', () => {
  const plan = normalizeBatchPlan({
    items: [null, { title: '   ' }, { title: '唯一一批', status: 'pending' }]
  })
  assert.equal(plan.items.length, 1)
  assert.equal(plan.autoAdvance, true)
  assert.equal(plan.startOnSettle, false)
})

test('进度：跳过与失败都不算完成，运行中单独计数', () => {
  const plan = normalizeBatchPlan({
    items: [
      { id: 'a', title: '一', status: 'done' },
      { id: 'b', title: '二', status: 'done' },
      { id: 'c', title: '三', status: 'running' },
      { id: 'd', title: '四', status: 'failed' },
      { id: 'e', title: '五', status: 'skipped' },
      { id: 'f', title: '六', status: 'pending' }
    ]
  })
  assert.deepEqual(batchProgress(plan), {
    total: 6,
    done: 2,
    failed: 1,
    skipped: 1,
    pending: 1,
    running: 1,
    currentIndex: 3,
    ratio: 2 / 6
  })
})

test('没有计划时进度为零且不抛错', () => {
  assert.deepEqual(batchProgress(null), {
    total: 0,
    done: 0,
    failed: 0,
    skipped: 0,
    pending: 0,
    running: 0,
    currentIndex: 0,
    ratio: 0
  })
})

test('展示行：状态决定标记与样式，运行中不留静态标记', () => {
  const plan = normalizeBatchPlan({
    items: [
      { id: 'a', title: '一', status: 'done' },
      { id: 'b', title: '二', status: 'running' },
      { id: 'c', title: '三', status: 'failed' },
      { id: 'd', title: '四', status: 'skipped' },
      { id: 'e', title: '五', status: 'pending' }
    ]
  })
  const rows = batchRows(plan)
  assert.deepEqual(
    rows.map((row) => [row.index, row.mark, row.className]),
    [
      [1, '✓', 'is-done'],
      [2, '', 'is-active'],
      [3, '!', 'is-failed'],
      [4, '–', 'is-skipped'],
      [5, '○', 'is-pending']
    ]
  )
  assert.deepEqual(
    rows.map((row) => [row.isDone, row.isActive, row.isFailed, row.isSkipped]),
    [
      [true, false, false, false],
      [false, true, false, false],
      [false, false, true, false],
      [false, false, false, true],
      [false, false, false, false]
    ]
  )
  // key 不能重复：同一批失败重跑时 id 可能缺失，退化成「序号-标题」也仍然唯一。
  assert.equal(new Set(rows.map((row) => row.key)).size, rows.length)
})

test('没有计划时展示行为空数组', () => {
  assert.deepEqual(batchRows(null), [])
  assert.deepEqual(batchRows({}), [])
})

test('指定远程主机的批次保留引用并带远程标记', () => {
  const plan = normalizeBatchPlan({
    items: [
      { id: 'r', title: '远程', status: 'pending', hostId: 'host-1', sessionId: 'sess-1' },
      { id: 'l', title: '本地', status: 'pending' }
    ]
  })
  assert.equal(plan.items[0].hostId, 'host-1')
  assert.equal(plan.items[0].sessionId, 'sess-1')
  assert.equal(plan.items[1].hostId, '')
  assert.deepEqual(
    batchRows(plan).map((row) => row.remote),
    [true, false]
  )
  assert.ok(chatSource.includes("row.remote"), '会话页没有显示远程批次标记')
})

/**
 * 电脑端推来的批次要能走到手机面板上。
 * store/index.js 顶层就会摸 uni 与网络，没法 import 成单例来跑，
 * 所以这几条断言盯住管道上的四个点（与 test/chat-canvas.test.mjs 同一手法）。
 */
test('store 把 batches.changed 应用成面板数据', () => {
  assert.match(storeSource, /case 'batches\.changed':/, '缺少 batches.changed 事件分支')
  assert.match(
    storeSource,
    /case 'batches\.changed':[\s\S]{0,200}applySessionBatches\(event\.sessionId, event\.batches\)/,
    '事件没有把批次交给 applySessionBatches'
  )
  const apply = storeSource.slice(
    storeSource.indexOf('function applySessionBatches'),
    storeSource.indexOf('function normalizeSession')
  )
  assert.ok(apply.includes('normalizeBatchPlan(batches)'), 'applySessionBatches 没有归一化')
  assert.ok(apply.includes('listed.batches = next'), '列表里的会话没有被更新')
  assert.ok(apply.includes('store.currentSession.batches = next'), '当前会话没有被更新')
})

test('列表摘要不带批次时保留本地已知的计划', () => {
  // 切片终点必须取 applySessions 之后出现的函数：withoutRunState 在本文件里排在它之前。
  const apply = storeSource.slice(
    storeSource.indexOf('function applySessions'),
    storeSource.indexOf('function rememberHistory')
  )
  assert.ok(apply.length > 500, '切片失败：没取到 applySessions 函数体')
  assert.ok(
    apply.includes('localBatches[session.id] = session.batches'),
    '没有暂存本地批次'
  )
  assert.ok(
    apply.includes('if (!row.batches && localBatches[row.id]) row.batches = localBatches[row.id]'),
    '没有把本地批次回填到列表行'
  )
})

test('冷启动缓存里的运行中批次归回待跑', () => {
  assert.match(storeSource, /function withoutRunState[\s\S]{0,800}rest\.batches = \{/)
})

test('会话页给五种状态各自中文文案', () => {
  const block = chatSource.slice(
    chatSource.indexOf('batchStatusText(status)'),
    chatSource.indexOf('return t(\'待跑\')') + 20
  )
  for (const pair of [
    ["status === 'running'", "t('进行中')"],
    ["status === 'done'", "t('已完成')"],
    ["status === 'failed'", "t('失败')"],
    ["status === 'skipped'", "t('已跳过')"],
    ["t('待跑')", "t('待跑')"]
  ]) {
    assert.ok(
      block.indexOf(pair[0]) !== -1 && block.includes(pair[1]),
      `缺少状态文案 ${pair[0]} -> ${pair[1]}`
    )
  }
  assert.ok(chatSource.includes('{{ batchStatusText(row.status) }}'), '模板没有渲染状态文案')
})
