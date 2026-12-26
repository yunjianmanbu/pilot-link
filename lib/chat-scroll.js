/**
 * 会话页滚动落点的纯逻辑（便于单测，页面只照着做）。
 *
 * 消息区是 `<scroll-view :scroll-into-view="id">`。uni 的 scroll-into-view 只在
 * 属性值真正变化时执行一次滚动，重复赋同一个 id 不会再滚。首屏打开会话时，
 * 第一次「到底」往往发生在正文还没到（页面里只有一张加载提示）、或者正文刚渲染
 * 而 markdown、图片、执行步骤还没把它撑高的时候；之后再赋同一个 `chat-bottom`
 * 不生效，界面就停在很上面的位置——用户看到的就是「打开会话默认显示很早之前的消息」。
 *
 * 这里定四件事：
 *  1. 每次到底都换一个锚点 id（两个同位置锚点交替），保证值一定变化；
 *  2. 内容常在滚动之后才长高，到底后还要在几个延迟点各补一次；
 *  3. 用 isNearBottom 把「用户自己上翻」和「程序滚动」分开：上翻后不再抢回底部，
 *     滚回底部时重新跟随；
 *  4. isNearBottom 量不到可信信息时返回 null，页面保持原状态——一条没方向的
 *     滚动事件不能把用户的上翻状态冲掉，否则流式增量又把人拽回底部。
 *
 * 往下是「下拉到顶翻更早一页」的两条纯判定（shouldLoadEarlierOnUpper /
 * resolveUpperArmed），同样只在这里管状态，页面只搬数。
 */

/** 两个同位置的底部锚点，模板里都渲染在消息末尾，轮流被指向。 */
export const BOTTOM_ANCHORS = ['chat-bottom-a', 'chat-bottom-b']

/**
 * 到底之后补滚的时间点（毫秒，相对调用时刻）。
 *
 * 首屏正文、markdown 渲染、图片撑高都发生在滚动之后，只滚一次会停在半空。
 * 取 160/480 两档：覆盖常见的一帧到两次布局，又不会在流式时拖出一串定时器。
 */
export const BOTTOM_FOLLOW_DELAYS = [160, 480]

/** 判定「已经在底部」的容差（px）：子像素与行高取整会差一两像素。 */
export const NEAR_BOTTOM_TOLERANCE = 24

/**
 * 下一个底部锚点 id。
 *
 * 永远返回与当前不同的那个：值不变 uni 就不会重新执行 scrollIntoView。
 * 当前指向某条消息锚点（会话记录定位）时给第一个底部锚点。
 */
export function nextBottomAnchor(current) {
  return String(current || '') === BOTTOM_ANCHORS[0] ? BOTTOM_ANCHORS[1] : BOTTOM_ANCHORS[0]
}

/**
 * 现在能不能自动跟到底部。
 *
 * `focusMessageId` 非空表示用户从会话记录点了某条消息进来，界面要停在命中项：
 * 这时任何自动到底都会把他从那一页拽走，所以一律不跟。
 * `nearBottom === false` 是用户自己上翻留下的状态，也不跟。
 */
export function stickToBottom(input) {
  const value = input && typeof input === 'object' ? input : {}
  if (value.focusMessageId) return false
  return value.nearBottom !== false
}

/**
 * 由一次 scroll 事件算出「现在还在不在底部」。
 *
 * 返回值三态：
 *  - `true`  在底部（内容撑不满一屏也算在底部）；
 *  - `false` 已经离开底部，用户正在翻历史；
 *  - `null`  这一条事件量不到任何可信信息，**不要改跟随状态**。
 *
 * 几何字段可用时以「距底还差多少」为准，对比方向更可靠：程序用
 * scroll-into-view 滚动时会追加一条 deltaY 为正的事件，方向判定会把它当成
 * 用户在下滑。量不到几何时退回方向判定，但只在方向明确时才下结论：
 * uni 的 scroll 事件常常只带 scrollTop，deltaY 缺失或为 0，此时若当成「在底部」，
 * 用户手指上翻留下的 `nearBottom = false` 会被一条没有方向的滚动事件冲掉，
 * 下一条流式增量就把他拽回最底部。
 */
export function isNearBottom(input) {
  const value = input && typeof input === 'object' ? input : {}
  const tolerance =
    Number(value.tolerance) >= 0 ? Number(value.tolerance) : NEAR_BOTTOM_TOLERANCE
  const scrollTop = Number(value.scrollTop)
  const scrollHeight = Number(value.scrollHeight)
  const clientHeight = Number(value.clientHeight)
  const measurable =
    Number.isFinite(scrollTop) &&
    Number.isFinite(scrollHeight) &&
    Number.isFinite(clientHeight) &&
    scrollHeight > 0 &&
    clientHeight > 0
  if (measurable) return scrollHeight - scrollTop - clientHeight <= tolerance
  const deltaY = Number(value.deltaY)
  if (!Number.isFinite(deltaY) || deltaY === 0) return null
  return deltaY > 0
}

/**
 * 把一次 scroll 事件换算成「新的跟随状态 + 新的位移基线」——页面只搬数。
 *
 * 两类信息都拿不到（没有 scrollHeight/clientHeight、也没有 deltaY）时，只用
 * scrollTop 的位移下最保守的结论：位置往上走了就一定离开了底部；往下的位移
 * 不下结论（可能是流式内容在长高，也可能只是程序自己在滚），保持原状态，
 * 等真正滚到底时由 scrolltolower 恢复跟随。
 * `needViewport=true` 告诉页面：事件里有 scrollTop/scrollHeight，就是缺消息区
 * 高度，该补量一次；两者都没有时量也没用，不会白白触发。
 */
export function resolveFollowState(input) {
  const value = input && typeof input === 'object' ? input : {}
  const rawTop = Number(value.scrollTop)
  const top = Number.isFinite(rawTop) ? rawTop : null
  const rawHeight = Number(value.scrollHeight)
  const hasScrollHeight = Number.isFinite(rawHeight) && rawHeight > 0
  const hasClientHeight = Number(value.clientHeight) > 0
  // 基线被置空（换了会话）时不能当 0 用，否则首屏的正常滚动会被当成上翻。
  const previousTop = Number.isFinite(value.previousTop) ? value.previousTop : null
  const near = isNearBottom({
    tolerance: value.tolerance,
    deltaY: value.deltaY,
    scrollTop: value.scrollTop,
    scrollHeight: value.scrollHeight,
    clientHeight: value.clientHeight
  })
  const needViewport = top !== null && hasScrollHeight && !hasClientHeight
  if (near !== null) {
    return { nearBottom: near, top: top === null ? previousTop : top, needViewport }
  }
  const movedUp = top !== null && previousTop !== null && top < previousTop - 1
  return {
    nearBottom: movedUp ? false : value.nearBottom,
    top: top === null ? previousTop : top,
    needViewport
  }
}

/** 消息区距顶多少像素以内算「到顶」（uni scroll-view 的 upper-threshold）。 */
export const UPPER_LOAD_THRESHOLD = 48

/**
 * 每次 scroll 事件更新「下一次到顶能不能自动翻页」的放行状态。
 *
 * 离开顶部超过阈值就放行，一旦放行就保持到被消费（真的翻了一页或换了会话）。
 * 不能在回到顶部的那一条事件里又把放行取消：真机上「到顶」和「scrolltoupper」
 * 往往同一拍发，取消之后下拉永远翻不动。首屏内容比一屏短时 scrollTop 一直是 0，
 * 所以也不会放行，避免一进会话就把整段历史自动翻完。
 */
export function resolveUpperArmed(input) {
  const value = input && typeof input === 'object' ? input : {}
  if (value.armed === true) return true
  const top = Number(value.scrollTop)
  if (!Number.isFinite(top)) return false
  const threshold =
    Number(value.threshold) > 0 ? Number(value.threshold) : UPPER_LOAD_THRESHOLD
  return top > threshold
}

/**
 * 下拉到顶时该不该自动加载上一页。
 *
 * 只认用户自己翻到顶（armed）；正在加载、已经翻到最早一页、定位到某条命中消息时
 * 都不自动翻。
 */
export function shouldLoadEarlierOnUpper(input) {
  const value = input && typeof input === 'object' ? input : {}
  if (value.armed !== true) return false
  if (value.loading) return false
  if (!value.hasMore) return false
  if (value.newer || value.focus) return false
  return true
}
