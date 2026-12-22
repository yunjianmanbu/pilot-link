// 「完成提醒」的判定只放一处：首页会话列表要据此决定顶部汇总上的「清空」按钮出现与否，
// store 要据此挑出要清掉的标记。两边口径一旦分叉，就会出现「界面说有 3 条可清、点了
// 却没动静」这种只能靠发版才能修的问题。
//
// 提醒分两种：done（任务跑完了还没点开）和 failed（失败待查看）。
// 这里只管 done：failed 是让用户去处理失败的，顺手清掉等于把问题藏起来。
// 另外只清标记，不删会话——任务记录、消息和回退点都留在原地。

/** 这条提醒是否属于「已完成待查看」（可以清掉的那一类）。 */
export function isDoneUnread(entry) {
  if (!entry || typeof entry !== 'object') return false
  return entry.status !== 'failed'
}

/**
 * 从「会话 id → 提醒」映射里挑出可清的 id，顺序跟传进来的会话列表一致。
 *
 * 传入会话列表是为了跳过已经被删、但本地还留着标记的那些 id：
 * 它们在界面上没有对应的一行，清掉也看不到反馈。
 */
export function doneUnreadIds(unreadMap, sessions) {
  const marks = unreadMap && typeof unreadMap === 'object' ? unreadMap : {}
  const list = Array.isArray(sessions) ? sessions : []
  const ids = []
  for (const session of list) {
    const id = String(session?.id || '')
    if (!id) continue
    if (isDoneUnread(marks[id])) ids.push(id)
  }
  return ids
}
