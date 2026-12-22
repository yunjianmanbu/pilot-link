/**
 * 只给电脑端看的运行内部提示。
 *
 * 电脑端在 `notice` 事件上标 `desktopOnly`（见桌面端 `src/main/agent/loop.ts` 的
 * 步数预算延展提示）。手机端 `store/index.js` 收到带标记的 notice 直接忽略。
 * 但升级前版本组合、或中继转发的旧帧里没有这个字段，手机端仍会把它弹成吐司，
 * 所以这里按文案再挡一道：这类进度提示只对电脑端有意义，手机上任何版本都不该显示。
 */
const DESKTOP_ONLY_NOTICE_PATTERNS = [
  /^步数预算自动延展到\s*\d+\s*\/\s*\d+\s*步/,
]

export function isDesktopOnlyNotice(event) {
  if (!event || typeof event !== 'object') return false
  if (event.desktopOnly === true) return true
  const message = typeof event.message === 'string' ? event.message : ''
  if (!message) return false
  return DESKTOP_ONLY_NOTICE_PATTERNS.some((pattern) => pattern.test(message))
}
