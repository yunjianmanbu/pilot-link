/**
 * 属于「自进化」体系的通知主题。
 *
 * 产品版电脑端（非 dev 通道）没有进化入口，这类提示也就没有落点。电脑端的
 * `broadcast` 已经把这几类丢掉，这里是手机侧的第二道防线：升级前后版本的
 * 组合、或中继转发的旧帧，都不该让一条「进化」提示出现在铃铛里。
 *
 * 名单与桌面端 `src/shared/evolution.ts` 的 `EVOLUTION_NOTICE_TOPICS` 一致；
 * 手机端是独立工程，不共用模块，改动时两边一起改。
 */
export const EVOLUTION_NOTICE_TOPICS = ['reflect', 'supervisor', 'evolve', 'module-check', 'quality']

export function isEvolutionNoticeTopic(topic) {
  return typeof topic === 'string' && EVOLUTION_NOTICE_TOPICS.includes(topic)
}
