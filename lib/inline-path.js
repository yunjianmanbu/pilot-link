/**
 * 会话正文里出现的本机路径：认出它、剥掉行号、换算成工作区相对路径。
 *
 * 纯函数，不碰 uni、不碰 DOM —— 单测在 Node 里直接 import。渲染层只拿它决定
 * 「这段文字要不要变成一个可点的资源按钮」，真正的目录跳转与图片读取由页面完成。
 *
 * 手机端不能像电脑端那样把正文里的路径做成行内链接：助手回复走 rich-text，
 * 内部节点收不到点击。所以这里换一条路——从正文里把路径抽出来，列成按钮行。
 */

import { extensionOf } from './media.js'

const IMAGE_TYPES = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif'])

/**
 * 结尾的 `:12`、`:12:5`、`:12-34`、`#L12`、`#L12-L20` 是行号，不是路径的一部分。
 * 先剥掉再定位，否则 `store.ts:2668` 会被当成一个不存在的文件名。
 */
export function stripLineSuffix(raw) {
  return String(raw || '')
    .trim()
    .replace(/^`+|`+$/g, '')
    .replace(/^["']|["']$/g, '')
    .replace(/#L\d+(?:-L?\d+)?$/i, '')
    .replace(/:\d+(?::\d+)?(?:-\d+)?$/, '')
}

/** Windows 盘符路径：`E:\a\b.ts`、`E:/a/b.ts`。 */
const WINDOWS_PATH = /^[A-Za-z]:[\\/][^<>:"|?*\r\n]+$/

/** POSIX 绝对路径：至少两段，`/media` 这种单段（多半是路由）不算。 */
const POSIX_PATH = /^\/(?:[^/\s]+\/)+[^/\s]+$/

/**
 * 工作区相对路径：`src/main/store.ts`、`pilot/scripts/x.mjs`。
 * 要求至少一个目录段加一个带扩展名的文件名，`and/or` 这类正文斜杠词不会中招。
 */
const RELATIVE_PATH = /^(?:\.\/)?(?:[\w@.+-]+\/)+[\w@.+-]+\.[A-Za-z][A-Za-z0-9]{0,7}$/

/**
 * 这段文本看起来像一个本机文件路径吗。
 *
 * 判定故意保守：宁可少认，也不要把正文里的普通代码变成一个点开就报错的按钮。
 */
export function looksLikeLocalPath(text) {
  const value = stripLineSuffix(text)
  if (!value || value.length > 300) return false
  // URL 有 scheme，不能当成本机路径。
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return false
  if (WINDOWS_PATH.test(value)) return value.split(/[\\/]/).filter(Boolean).length >= 2
  if (POSIX_PATH.test(value)) return true
  return RELATIVE_PATH.test(value)
}

export function isImagePath(path) {
  return IMAGE_TYPES.has(extensionOf(stripLineSuffix(path)))
}

/** 统一成 `/` 分隔，并去掉结尾斜杠（盘符大小写保持原样）。 */
function normalizeSlashes(value) {
  return String(value || '').replace(/\\/g, '/').replace(/\/+$/, '')
}

/**
 * 把绝对路径换算成工作区相对路径（`/` 分隔）；不在这个工作区里返回 null。
 * Windows 盘符与目录名大小写不敏感，所以比较用小写，切片仍用原串长度。
 */
export function workspaceRelativeOf(root, absolute) {
  if (!root || !absolute) return null
  const base = normalizeSlashes(root).trim()
  const target = normalizeSlashes(absolute).trim()
  if (!base || !target) return null
  const baseLower = base.toLowerCase()
  const targetLower = target.toLowerCase()
  if (targetLower === baseLower) return '.'
  if (!targetLower.startsWith(`${baseLower}/`)) return null
  return target.slice(base.length + 1)
}

/**
 * 正文里的一段路径 → 页面可以直接用的工作区相对路径。
 *
 * - 绝对路径：必须落在会话工作区里，否则返回 null（手机端只能列工作区内的目录）。
 * - 相对路径：原样当作相对路径，存在性交给电脑端的 files.list / files.read 校验。
 */
export function toWorkspaceRelative(root, raw) {
  const value = stripLineSuffix(raw)
  if (!value) return null
  const absolute = /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('/')
  if (!absolute) {
    const relative = value.replace(/^\.\//, '')
    return relative || null
  }
  if (!root) return null
  const relative = workspaceRelativeOf(root, value)
  return relative && relative !== '.' ? relative : null
}

/** 文件所在的目录（相对路径、`/` 分隔）；根目录返回 `.`。 */
export function dirOfPath(relative) {
  const normalized = normalizeSlashes(relative)
  const at = normalized.lastIndexOf('/')
  return at <= 0 ? '.' : normalized.slice(0, at)
}

/** 路径最后一段：`a/b/store.ts` → `store.ts`。 */
export function fileNameOf(raw) {
  const parts = normalizeSlashes(stripLineSuffix(raw)).split('/').filter(Boolean)
  return parts.length ? parts[parts.length - 1] : stripLineSuffix(raw)
}

/**
 * 按钮上显示的短标签：文件名，前面留一级目录便于区分同名文件。
 * 完整路径放在点击后的目标里，正文不必为一条路径换行。
 */
export function pathLabelOf(raw) {
  const value = stripLineSuffix(raw)
  const suffix = /:\d+(?::\d+)?(?:-\d+)?$|#L\d+(?:-L?\d+)?$/i.exec(String(raw || '').trim())
  const parts = normalizeSlashes(value).split('/').filter(Boolean)
  const name = parts.length ? parts[parts.length - 1] : value
  const parent = parts.length > 1 ? parts[parts.length - 2] : ''
  const head = parent && parent.length <= 18 ? `${parent}/${name}` : name
  return `${head}${suffix ? suffix[0] : ''}`
}

/**
 * 正文里值得做成按钮的本机路径。
 *
 * 只认两种写法，和电脑端保持同一口径：
 * 1. 反引号包起来的内容（作者自己声明这是代码 / 路径）；
 * 2. 正文里裸写的盘符路径（`E:\code\...`），且不含空格。
 *
 * 图片路径不进这里 —— 它们由 extractImageRefs 交给图片预览那一条链路。
 */
export function extractLocalPaths(text, limit = 6) {
  const source = String(text || '')
  const found = []
  const seen = new Set()
  const push = (raw) => {
    if (found.length >= limit) return
    const value = stripLineSuffix(raw)
    if (!value || seen.has(value)) return
    if (!looksLikeLocalPath(value)) return
    if (isImagePath(value)) return
    seen.add(value)
    found.push({ path: value, label: pathLabelOf(raw) })
  }
  const code = /`([^`\n]{1,300})`/g
  let match = code.exec(source)
  while (match) {
    push(match[1])
    match = code.exec(source)
  }
  const bare = /[A-Za-z]:[\\/][^\s`"'<>|]+/g
  match = bare.exec(source)
  while (match) {
    push(match[0])
    match = bare.exec(source)
  }
  // 正文里裸写的图片直链（不在 Markdown 图片语法里）：手机能直接看，也收进来。
  // 路径列表里的 push 会因 looksLikeLocalPath 对 URL 返回 false 而自动跳过。
  const links = /https?:\/\/[^\s`"'()<>]+/g
  match = links.exec(source)
  while (match) {
    push(match[0])
    match = links.exec(source)
  }
  return found
}

/**
 * 正文里引用的图片：Markdown 图片语法，或反引号 / 裸写的图片文件路径。
 *
 * `remote` 为 true 时是 http(s) 直链，手机端可以直接预览；否则要回电脑端读字节。
 */
export function extractImageRefs(text, limit = 6) {
  const source = String(text || '')
  const found = []
  const seen = new Set()
  const push = (raw) => {
    if (found.length >= limit) return
    const value = stripLineSuffix(raw)
    if (!value || seen.has(value)) return
    const remote = /^https?:\/\//i.test(value)
    if (remote ? !isImagePath(value) : !(isImagePath(value) && looksLikeLocalPath(value))) return
    seen.add(value)
    found.push({ path: value, name: pathLabelOf(value), remote })
  }
  const markdown = /!\[[^\]\n]*\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g
  let match = markdown.exec(source)
  while (match) {
    push(match[1])
    match = markdown.exec(source)
  }
  const code = /`([^`\n]{1,300})`/g
  match = code.exec(source)
  while (match) {
    push(match[1])
    match = code.exec(source)
  }
  const bare = /[A-Za-z]:[\\/][^\s`"'<>|]+/g
  match = bare.exec(source)
  while (match) {
    push(match[0])
    match = bare.exec(source)
  }
  // 正文里裸写的图片直链（不在 Markdown 图片语法里）：手机能直接看，也收进来。
  // 路径列表里的 push 会因 looksLikeLocalPath 对 URL 返回 false 而自动跳过。
  const links = /https?:\/\/[^\s`"'()<>]+/g
  match = links.exec(source)
  while (match) {
    push(match[0])
    match = links.exec(source)
  }
  return found
}
