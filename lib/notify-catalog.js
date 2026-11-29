/**
 * 通知事件目录的显示文案。
 *
 * 目录由电脑端下发（主进程 `src/shared/notify-events.ts` 的 NOTIFY_EVENTS），一份定义
 * 同时带两套文案：`zh`/`en` 与 `zhHint`/`enHint`。主进程不判断界面语言，中文与英文
 * 都由手机端在渲染时挑，改文案只改那一个文件，两边顺序与措辞不会漂移。
 *
 * 所以手机端不能读 `entry.label`——目录里并没有这个字段，那个位置只剩事件代号
 * （`run.failed`、`approval.required`），中文模式下整列就显示成英文 id。
 * 老版本电脑端若真的下发了 `label`/`hint`，这里仍然认，按兜底处理。
 */

const pick = (...values) => {
  for (const value of values) {
    const text = typeof value === 'string' ? value.trim() : ''
    if (text) return text
  }
  return ''
}

/** 事件名：中文取 `zh`，英文取 `en`；都缺时回落到 `label`，最后才是事件 id。 */
export function notifyEventLabel(entry, locale) {
  if (!entry) return ''
  const zh = pick(entry.zh)
  const en = pick(entry.en)
  const legacy = pick(entry.label)
  const fallback = pick(entry.id)
  return locale === 'en' ? pick(en, zh, legacy, fallback) : pick(zh, en, legacy, fallback)
}

/** 事件说明：与事件名同一套规则，只是字段换成 `zhHint`/`enHint`。 */
export function notifyEventHint(entry, locale) {
  if (!entry) return ''
  const zh = pick(entry.zhHint)
  const en = pick(entry.enHint)
  const legacy = pick(entry.hint)
  return locale === 'en' ? pick(en, zh, legacy) : pick(zh, en, legacy)
}

export function notifyEventTexts(entry, locale) {
  return {
    label: notifyEventLabel(entry, locale),
    hint: notifyEventHint(entry, locale)
  }
}
