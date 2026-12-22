/**
 * 默认工作区的落点判定。
 *
 * 电脑端在 `workspaces.list` 里回传 `defaultWorkspacePath`（设置里那个「新建任务
 * 不必先选文件夹」的位置）。手机端只接受「它确实是当前已打开的工作区之一」的
 * 那一个：电脑端刚删掉这个目录、或回传的是另一种大小写 / 分隔符时，宁可回退到
 * 项目选择器，也不要把任务建进一个不存在的目录。
 *
 * 单独放 lib 里是为了能直接测：store 是 reactive 的全局单例，页面拿到的值必须
 * 经过这一道过滤。
 */

/** 工作区路径比较：统一分隔符、去掉尾部斜杠并忽略大小写（电脑端平台未知）。 */
export function workspacePathKey(value) {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase()
}

/**
 * @param {unknown} roots 已打开的工作区路径列表（电脑端 workspaces.list 的 workspaces）
 * @param {unknown} preferred 电脑端回传的默认工作区
 * @returns {string} 可用的默认工作区原样路径；不可用时为空串
 */
export function resolveDefaultWorkspace(roots, preferred) {
  const want = typeof preferred === 'string' ? preferred.trim() : ''
  if (!want) return ''
  const list = Array.isArray(roots) ? roots.filter((root) => typeof root === 'string' && root) : []
  const key = workspacePathKey(want)
  return list.find((root) => workspacePathKey(root) === key) || ''
}
