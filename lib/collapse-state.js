/**
 * 首页「项目 / 工作区」分组的收起状态。
 *
 * 点分组头收起该工作区下的会话，再点展开。这是「我看到哪一行」的浏览状态，
 * 但用户会希望下次打开 App 还是收着的那几组，所以落盘保留。
 *
 * 存的是分组 key（会话的 cwd，老会话退回项目名），不是下标：分组按最近活跃
 * 时间重排，用下标会在下次打开时收错组。
 *
 * 读侧一律容错——存储坏了、版本不符、元素不是字符串都当成「全部展开」。
 * 收起状态读丢的后果只是多点一下，不值得让首页因此报错。
 *
 * 「磁盘」= uni storage，键与全站其它偏好一致用 pilot-app.* 前缀。
 *
 * 写法必须与 lib/storage.js 一致：直接 `uni.getStorageSync(...)`。
 * 不能先取 `window.uni` 再判断有没有 setStorageSync —— H5 产物把 uni API
 * 编成内部对象注入调用点，`window.uni` 只是一个空壳（实测 setStorageSync 为
 * undefined），那样写会让状态永远写不进去、刷新后又全部展开。
 */

const COLLAPSED_KEY = 'pilot-app.collapsed-groups.v1'
const COLLAPSED_VERSION = 1
// 上限只是防御：正常一两百个工作区以内，超出部分按存储顺序截断。
const COLLAPSED_LIMIT = 200

function readRaw() {
  try {
    const raw = uni.getStorageSync(COLLAPSED_KEY)
    if (!raw) return null
    return typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch {
    return null
  }
}

/** 读出已收起的项目 key 列表；任何异常都返回空列表（= 全部展开）。 */
export function loadCollapsedGroups() {
  const data = readRaw()
  if (!data || Number(data.v) !== COLLAPSED_VERSION || !Array.isArray(data.keys)) return []
  const keys = []
  for (const item of data.keys) {
    const key = String(item ?? '').trim()
    if (!key || keys.includes(key)) continue
    keys.push(key)
    if (keys.length >= COLLAPSED_LIMIT) break
  }
  return keys
}

/** 落盘。空列表也写一条，表示「全部展开」。 */
export function saveCollapsedGroups(keys) {
  const list = []
  if (Array.isArray(keys)) {
    for (const item of keys) {
      const key = String(item ?? '').trim()
      if (!key || list.includes(key)) continue
      list.push(key)
      if (list.length >= COLLAPSED_LIMIT) break
    }
  }
  try {
    uni.setStorageSync(COLLAPSED_KEY, JSON.stringify({ v: COLLAPSED_VERSION, keys: list }))
  } catch {
    // 写满或没有权限时只影响「下次是否还记得」，当前这次点击照样生效。
  }
  return list
}

/** 切换一个分组的收起状态，返回新的列表（不改入参）。 */
export function toggleCollapsedGroup(keys, key) {
  const value = String(key ?? '').trim()
  const list = Array.isArray(keys) ? keys.slice() : []
  if (!value) return list
  const index = list.indexOf(value)
  if (index >= 0) list.splice(index, 1)
  else list.push(value)
  return list
}
