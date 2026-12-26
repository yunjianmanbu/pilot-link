import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  BOTTOM_ANCHORS,
  BOTTOM_FOLLOW_DELAYS,
  NEAR_BOTTOM_TOLERANCE,
  UPPER_LOAD_THRESHOLD,
  isNearBottom,
  nextBottomAnchor,
  resolveFollowState,
  resolveUpperArmed,
  shouldLoadEarlierOnUpper,
  stickToBottom
} from '../lib/chat-scroll.js'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const PAGE = fs.readFileSync(path.join(ROOT, 'pages/chat/index.vue'), 'utf8')

// 打开会话停在很早之前的消息，根因是 scroll-into-view 只在值变化时滚动：
// 首屏第一次到底时正文还没到，之后再赋同一个 id 不再生效。下面这几条锁住
// 「每次到底都必须换一个锚点」和「用户主动上翻后不再拽回底部」两条判据。

test('到底锚点每次都要变，重复同一个值不会重新滚动', () => {
  const first = nextBottomAnchor('')
  const second = nextBottomAnchor(first)
  assert.notEqual(first, second)
  assert.equal(second, first === BOTTOM_ANCHORS[0] ? BOTTOM_ANCHORS[1] : BOTTOM_ANCHORS[0])
})

test('连续到底时锚点在两个值之间来回，不会停在同一个值上', () => {
  let current = ''
  const seen = []
  for (let i = 0; i < 6; i += 1) {
    current = nextBottomAnchor(current)
    seen.push(current)
    assert.ok(BOTTOM_ANCHORS.includes(current), `未知锚点 ${current}`)
  }
  for (let i = 1; i < seen.length; i += 1) {
    assert.notEqual(seen[i], seen[i - 1], '相邻两次到底必须指向不同锚点')
  }
})

test('当前停在某条消息锚点（会话记录定位）时，下一次到底回到首个底部锚点', () => {
  assert.equal(nextBottomAnchor('msg-abc123'), BOTTOM_ANCHORS[0])
})

test('补滚时间点递增且都在之后，不会和第一次滚动排在同一拍', () => {
  assert.ok(BOTTOM_FOLLOW_DELAYS.length >= 1)
  for (const delay of BOTTOM_FOLLOW_DELAYS) assert.ok(delay > 0, '补滚必须晚于首次滚动')
  for (let i = 1; i < BOTTOM_FOLLOW_DELAYS.length; i += 1) {
    assert.ok(BOTTOM_FOLLOW_DELAYS[i] > BOTTOM_FOLLOW_DELAYS[i - 1])
  }
})

test('默认跟随底部，用户上翻后不跟随', () => {
  assert.equal(stickToBottom({ nearBottom: true }), true)
  assert.equal(stickToBottom({}), true)
  assert.equal(stickToBottom({ nearBottom: false }), false)
  assert.equal(stickToBottom({ nearBottom: 'false' }), true, '只认布尔 false，字符串不算上翻')
})

test('会话记录定位窗口里绝不自动到底', () => {
  assert.equal(stickToBottom({ nearBottom: true, focusMessageId: 'm1' }), false)
  assert.equal(stickToBottom({ nearBottom: false, focusMessageId: 'm1' }), false)
})

test('距底还有一屏时不算在底部', () => {
  // 1000 高内容、视口 400、已滚到 100：离底 500px，明显还在翻历史。
  assert.equal(isNearBottom({ scrollTop: 100, scrollHeight: 1000, clientHeight: 400 }), false)
})

test('滚到底部附近算在底部，容差覆盖子像素误差', () => {
  const gap = NEAR_BOTTOM_TOLERANCE - 1
  assert.equal(
    isNearBottom({ scrollTop: 1000 - 400 - gap, scrollHeight: 1000, clientHeight: 400 }),
    true
  )
  assert.equal(isNearBottom({ scrollTop: 600, scrollHeight: 1000, clientHeight: 400 }), true)
})

test('内容还没撑满时视为在底部，首屏不会因为量不到距离而放弃跟随', () => {
  assert.equal(isNearBottom({ scrollTop: 0, scrollHeight: 120, clientHeight: 400 }), true)
})

test('量不到高度时退回方向判定：上翻离开、下滑跟随', () => {
  assert.equal(isNearBottom({ deltaY: -30 }), false)
  assert.equal(isNearBottom({ deltaY: 30 }), true)
})

test('没有方向的滚动事件不下结论，避免把用户的上翻状态冲掉', () => {
  // uni 的 scroll 事件常只带 scrollTop：deltaY 缺失或为 0 时既不能说在底部，
  // 也不能说在上翻。以前返回 true，一条没方向的滚动就会让流式增量把人拽回底部。
  assert.equal(isNearBottom({ deltaY: 0 }), null)
  assert.equal(isNearBottom({}), null)
  assert.equal(isNearBottom({ scrollTop: 420 }), null)
  assert.equal(isNearBottom(null), null)
})

test('视口高度为 0 时不当作可量，不能因此判成「已离开底部」', () => {
  // 还没量到消息区高度时 clientHeight=0，若当成可量会算出离底 1000px。
  assert.equal(isNearBottom({ scrollTop: 0, scrollHeight: 1000, clientHeight: 0 }), null)
})

test('程序滚动产生的正 deltaY 不会把「在底部」判成上翻', () => {
  // scroll-into-view 到底时 uni 也会派一条 deltaY > 0 的 scroll 事件。
  assert.equal(isNearBottom({ deltaY: 120, scrollTop: 600, scrollHeight: 1000, clientHeight: 400 }), true)
})

// 下面几条看页面接线：纯逻辑对了但页面仍赋同一个锚点，bug 会原样回来。

test('消息末尾渲染了两个底部锚点，旧的单一 chat-bottom 已不再使用', () => {
  for (const anchor of BOTTOM_ANCHORS) {
    assert.ok(PAGE.includes(`id="${anchor}"`), `模板缺少锚点 ${anchor}`)
  }
  assert.ok(!/id="chat-bottom"/.test(PAGE), '模板里不应再有单锚点 chat-bottom')
})

test('到底一律走 nextBottomAnchor 轮换，不再赋同一个值', () => {
  assert.ok(PAGE.includes('from \'../../lib/chat-scroll.js\''), '页面没有引用滚动纯逻辑')
  assert.ok(PAGE.includes('nextBottomAnchor(this.scrollTarget)'), '到底没有经过锚点轮换')
  assert.ok(!PAGE.includes("this.scrollTarget = 'chat-bottom'"), '仍在直接赋旧的固定锚点')
  assert.ok(!/this\.scrollTarget = ''/.test(PAGE.split('scrollToFocus')[1] || ''), '定位滚动不再靠先清空再赋值')
})

test('首屏历史落下来后补一次到底，切换会话重新跟随底部', () => {
  assert.ok(PAGE.includes("'store.historyLoading'"), '缺少历史加载完成的监听')
  assert.ok(PAGE.includes('this.autoScroll(true)'), '历史抵达后没有强制到底')
  const sessionWatch = PAGE.slice(PAGE.indexOf("'store.currentSessionId'"))
  assert.ok(
    sessionWatch.slice(0, 1200).includes('this.nearBottom = true'),
    '切换会话没有把跟随状态复位'
  )
})

test('页面卸载时清掉到底补滚的定时器', () => {
  const unload = PAGE.slice(PAGE.indexOf('onUnload()'))
  assert.ok(unload.slice(0, 600).includes('_followTimers'), 'onUnload 没有清理补滚排期')
})

test('滚动判定用真实视口高度，并用三态结果决定改不改跟随', () => {
  assert.ok(PAGE.includes('clientHeight: this.viewportHeight || detail.clientHeight'), '没有把量到的视口高度传给判定')
  assert.ok(PAGE.includes('this.measureChatViewport()'), '没有测量消息区高度的方法')
  assert.ok(PAGE.includes("select('.messages')"), '测量的不是消息区本身')
  const scroll = PAGE.slice(PAGE.indexOf('onScroll(event)'), PAGE.indexOf('measureChatViewport(force = false)'))
  assert.ok(scroll.includes('resolveFollowState('), '页面没有走三态判定')
  assert.ok(scroll.includes('if (!resolved.needViewport) return'), '没有补量视口高度的触发点')
  assert.ok(scroll.includes('this._lastScrollTop = resolved.top'), '没有维护位移基线')
})

// 真机上的事件序列：App 端的 scroll 只带 scrollTop，没有 deltaY / scrollHeight。
// 用户往上翻之后，下一条事件不能把他重新判成「在底部」，否则流式增量又拽回去。
test('上翻后的连续滚动事件不会把跟随状态重新打开', () => {
  let state = { nearBottom: true, top: null }
  const feed = (scrollTop) => {
    const resolved = resolveFollowState({ ...state, previousTop: state.top, scrollTop })
    state = { nearBottom: resolved.nearBottom, top: resolved.top }
    return resolved
  }
  assert.equal(feed(0).nearBottom, true, '首屏第一次滚动就被当成上翻')
  assert.equal(feed(120).nearBottom, true, '往下滚不应判成上翻')
  const up = feed(80)
  assert.equal(up.nearBottom, false, '往上滚没有停止跟随')
  assert.equal(up.needViewport, false, '没有 scrollHeight 时不该白量视口')
  // 上翻后继续上翻（每一条都只带 scrollTop）
  assert.equal(feed(40).nearBottom, false)
  assert.equal(feed(0).nearBottom, false)
  // 上翻后又往下滚一点点：没有几何就不许翻回「跟随」，交给 scrolltolower
  assert.equal(feed(30).nearBottom, false, '没有几何时向下微滚动把跟随状态打开了')
})

test('几何可用时以「离底还差多少」为准，缺视口高度时请求补量', () => {
  // 只缺 clientHeight 时量不出距离，按约定保持原状态（不能凭方向把上翻者拉回底部），
  // 同时告诉页面该去量一次消息区高度。
  const resolved = resolveFollowState({
    nearBottom: false,
    previousTop: 100,
    scrollTop: 400,
    scrollHeight: 1000
  })
  assert.equal(resolved.nearBottom, false, '量不到距离时改写了跟随状态')
  assert.equal(resolved.needViewport, true, '有 scrollHeight 但没 clientHeight 时应该补量')
  const filled = resolveFollowState({
    previousTop: 400,
    scrollTop: 380,
    scrollHeight: 1000,
    clientHeight: 600
  })
  assert.equal(filled.nearBottom, true, '滚回到离底 20px（容差内）应恢复跟随')
  assert.equal(filled.needViewport, false, '几何齐了还在白量视口')
  assert.equal(filled.top, 380)
  // 离底超过容差就是真的走了：120px 不该算在底部。
  const far = resolveFollowState({ scrollTop: 280, scrollHeight: 1000, clientHeight: 600 })
  assert.equal(far.nearBottom, false, '离底 120px 被当成在底部')
})

test('上翻看历史时切回页面不会被强制拉回底部，新会话仍从最新一条开始', () => {
  const show = PAGE.slice(PAGE.indexOf('onShow()'), PAGE.indexOf('onHide()'))
  assert.ok(show.includes('this.nearBottom !== false'), 'onShow 仍无条件到底')
  assert.ok(PAGE.includes('onReady()'), '缺少 onReady 里的首次测量')
  const sessionWatch = PAGE.slice(PAGE.indexOf("'store.currentSessionId'"))
  assert.ok(sessionWatch.slice(0, 1200).includes('this._lastScrollTop = null'), '切换会话没有重置位移基线')
})

// 手机端不一次拉完整个会话：首屏只给看得见的一页，更早的消息用户下拉到顶再翻一页。
// 首屏内容比一屏短、或程序滚动压回顶部时也会发 scrolltoupper，不加放行门会把历史一次翻完。
test('下拉到顶才会自动翻更早一页，且放行只用一次', () => {
  assert.ok(UPPER_LOAD_THRESHOLD > 0)
  // 停在顶部（首屏刚打开、或正文不满一屏）不放行
  assert.equal(resolveUpperArmed({ armed: false, scrollTop: 0 }), false)
  assert.equal(resolveUpperArmed({ armed: false, scrollTop: UPPER_LOAD_THRESHOLD }), false)
  // 离开顶部后放行
  assert.equal(resolveUpperArmed({ armed: false, scrollTop: 200 }), true)
  // 回到顶部的那一条 scroll 事件不能把放行取消，否则 scrolltoupper 永远翻不动
  assert.equal(resolveUpperArmed({ armed: true, scrollTop: 0 }), true)
  // 拿不到 scrollTop 时保持原样
  assert.equal(resolveUpperArmed({ armed: true }), true)
  assert.equal(resolveUpperArmed({ armed: false }), false)

  const allowed = { armed: true, loading: false, hasMore: true, newer: false, focus: '' }
  assert.equal(shouldLoadEarlierOnUpper(allowed), true)
  assert.equal(shouldLoadEarlierOnUpper({ ...allowed, armed: false }), false, '未放行也翻了')
  assert.equal(shouldLoadEarlierOnUpper({ ...allowed, loading: true }), false, '正在加载时又发了一次')
  assert.equal(shouldLoadEarlierOnUpper({ ...allowed, hasMore: false }), false, '已经没有更早的消息了')
  assert.equal(shouldLoadEarlierOnUpper({ ...allowed, newer: true }), false, '有更新一页时不该自动往前翻')
  assert.equal(shouldLoadEarlierOnUpper({ ...allowed, focus: 'msg-1' }), false, '定位到命中消息时不该往前翻')
  assert.equal(shouldLoadEarlierOnUpper(null), false)
})

test('会话页把 scrolltoupper 接到下拉翻页，并在切换会话时清掉放行', () => {
  assert.ok(PAGE.includes('@scrolltoupper="onScrollToUpper"'), '消息区没有监听 scrolltoupper')
  assert.ok(PAGE.includes(':upper-threshold="upperLoadThreshold"'), '没有把阈值交给模板')
  assert.ok(PAGE.includes("from '../../lib/chat-scroll.js'"), '判定没走 lib/chat-scroll.js')
  const handler = PAGE.slice(PAGE.indexOf('onScrollToUpper()'), PAGE.indexOf('/** 输入框草稿的存储键'))
  assert.ok(handler.includes('shouldLoadEarlierOnUpper('), '处理函数没有走判定')
  assert.ok(handler.includes('this.upperArmed = false'), '放行没有消费掉，会连续翻页')
  assert.ok(handler.includes('void this.loadEarlier()'), '没有复用已有的加载更早')
  const sessionWatch = PAGE.slice(PAGE.indexOf("'store.currentSessionId'"))
  assert.ok(sessionWatch.slice(0, 1200).includes('this.upperArmed = false'), '切换会话没有清掉放行')
  assert.ok(PAGE.includes('this.upperArmed = resolveUpperArmed('), 'scroll 事件没有维护放行状态')
})
