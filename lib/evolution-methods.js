/**
 * 电脑端「自进化」处理器组的方法名。
 *
 * 桌面端把自进化拆成七组处理器（evolution / evolve / reflect / selfHeal /
 * selfCheck / moduleCheck / learning），产品版一条都不挂载（见主进程
 * `src/main/index.ts` 的 `evolution ? createEvolutionControls(...) : undefined`）。
 * 手机端各面板已经在入口按 `capabilities.evolution` 隐藏，但动作型函数本身没有
 * 守卫：一旦有第二条调用路径（深链打开的进化页、旧页面栈、后台轮询），请求仍会
 * 打到电脑端，换回一串「不支持该操作」，看起来像手机端坏了。所以统一在
 * `store/index.js` 的 `request()` 出口按方法前缀拦截。
 *
 * 名单与桌面端 `src/main/companion/server.ts` 的 switch 标签一一对应。
 */
export const EVOLUTION_METHOD_PREFIXES = [
  'evolution.',
  'evolve.',
  'reflect.',
  'selfHeal.',
  'selfCheck.',
  'moduleCheck.',
  'learning.'
]

/** 这个方法是否属于自进化处理器组。非字符串一律按「不是」处理。 */
export function isEvolutionMethod(method) {
  if (typeof method !== 'string') return false
  return EVOLUTION_METHOD_PREFIXES.some((prefix) => method.startsWith(prefix))
}
