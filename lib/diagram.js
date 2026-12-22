/**
 * 围栏代码块 → 图表：判断哪一块该当流程图看。
 *
 * 电脑端已经有一套同样的判定（`pilot/src/renderer/src/diagram.ts`，交给 mermaid
 * 真渲染）。手机端不能跑 mermaid：App 端页面由 webview 渲染，rich-text 支持的是
 * HTML 标签白名单，没有 svg，也没有 DOM 可操作。所以这里共用同一套「哪块是图」
 * 的判定，画法换成 `lib/mermaid-flow.js` 的分层盒子。
 *
 * 判定分两条路，与电脑端一致：
 * 1. 语言标记写了图种名（`mermaid`、`flowchart`、`graph` 等）——明确要求画图；
 * 2. 裸围栏（没有语言标记）但首行就是图种声明，例如 `graph TD`、`sequenceDiagram`。
 *    模型经常不加标记就吐图。没有标记且首行不像图时一律当普通代码块。
 *
 * 差别只有一处：电脑端 30 个图种全都能画，手机端目前只画 flowchart/graph 一族，
 * 时序图、类图等仍按代码块显示。判定仍然全认，所以「哪些块是图」两端一致，
 * 不会出现同一段回复在两端一个当代码、一个当图。
 */

/** 语言标记归一化：大小写、`-`、`_` 都不该让图种漏掉。 */
function normalizeTag(language) {
  return String(language ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '')
}

/** 写了这个标记就是 mermaid 一族：与电脑端同一张表。 */
const MERMAID_TAGS = new Set([
  'mermaid',
  'mermaidjs',
  'mmd',
  'flowchart',
  'graph',
  'sequencediagram',
  'classdiagram',
  'classdiagramv2',
  'statediagram',
  'statediagramv2',
  'erdiagram',
  'gantt',
  'mindmap',
  'timeline',
  'gitgraph',
  'journey',
  'quadrantchart',
  'requirementdiagram',
  'pie',
  'sankey',
  'sankeybeta',
  'xychart',
  'xychartbeta',
  'blockbeta',
  'packetbeta',
  'kanban',
  'zenuml',
  'c4context',
  'c4container',
  'c4component',
  'c4dynamic',
  'c4deployment',
  'architecturebeta',
  'radarbeta',
  'treemapbeta'
])

/** 手机端真能画出来的图种：分层盒子只对流程图成立。 */
const FLOWCHART_TAGS = new Set(['mermaid', 'mermaidjs', 'mmd', 'flowchart', 'graph'])

/** 既是图种又是普通英文词：`graph` 也可能是一段讲图的笔记。 */
const GENERIC_TAGS = new Set(['graph'])

/** 首行图种声明；顺序无关，一次正则匹配。 */
const DIAGRAM_HEADER =
  /^(flowchart|graph|sequenceDiagram|classDiagram(-v2)?|stateDiagram(-v2)?|erDiagram|journey|gantt|pie|quadrantChart|requirementDiagram|gitGraph|C4Context|C4Container|C4Component|C4Dynamic|C4Deployment|mindmap|timeline|zenuml|sankey-beta|xychart-beta|block-beta|packet-beta|kanban|architecture-beta|radar-beta|treemap-beta)(\s|$)/

/** ```` ```graph ```` 后面必须跟方向，`graph theory …` 不是图。 */
const GRAPH_HEADER = /^(flowchart|graph)\s+(TD|TB|BT|RL|LR)\b/

/** 没有语言标记时，只有这些才算「没写语言」，才允许按首行猜。 */
const BLANK_TAGS = new Set(['', 'text', 'txt', 'plain', 'plaintext', '纯文本'])

export function isMermaidTag(language) {
  return MERMAID_TAGS.has(normalizeTag(language))
}

/**
 * 首行（跳过空行、`%%` 注释与 front matter）是否是 mermaid 图种声明。
 *
 * front matter 是 mermaid 自己的语法（`---` 里的 title/config），裸围栏图块常带
 * 它；不跳过这一段，首行永远是 `---`，整块就认不出来。
 */
export function looksLikeMermaid(source) {
  const lines = String(source ?? '')
    .split('\n')
    .map((line) => line.trim())
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1)
    if (end > 0) lines.splice(0, end + 1)
  }
  for (const line of lines) {
    if (!line) continue
    if (line.startsWith('%%')) continue
    return DIAGRAM_HEADER.test(line)
  }
  return false
}

/** 取第一行真正的内容：跳过空行与 `%%` 注释行。 */
function firstContentLine(source) {
  return String(source ?? '')
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith('%%'))
}

/** 围栏信息行里的方向词：```` ```graph TD ```` 的 `TD` 就是这个位置。 */
const META_DIRECTION = /^(TD|TB|BT|RL|LR)\b/i

/**
 * 这块内容是否该画成图。
 *
 * 写了别的语言（js、python、diff……）就绝不猜：那是代码，画不出来还会盖掉源码。
 * `meta` 是围栏信息行里语言标记之后的部分（```` ```graph TD ```` 的 `TD`）。
 */
export function shouldRenderDiagram(source, language, meta) {
  if (!String(source ?? '').trim()) return false
  const tag = normalizeTag(language)
  if (MERMAID_TAGS.has(tag)) {
    if (!GENERIC_TAGS.has(tag)) return true
    const first = firstContentLine(source)
    if (first !== undefined && GRAPH_HEADER.test(first)) return true
    return META_DIRECTION.test(String(meta ?? '').trim())
  }
  if (!BLANK_TAGS.has(tag)) return false
  return looksLikeMermaid(source)
}

/** 通用标记：它们只说「这是 mermaid」，本身不是图种名。 */
const ALIAS_TAGS = new Set(['mermaid', 'mermaidjs', 'mmd'])

/**
 * 交给绘制层的源码。
 *
 * mermaid 只看正文首行有没有图种声明，而三种常见围栏写法都把声明写在信息行里：
 * ```` ```stateDiagram-v2 ````、```` ```graph TD ````、```` ```mermaid graph LR ````。
 * 这里把信息行里的那部分补回第一行，正文一个字符不改，于是回退到源码时看到的仍是
 * 模型原来写的内容。
 */
export function diagramSource(source, language, meta) {
  const tag = String(language ?? '').trim()
  const normalized = normalizeTag(tag)
  const extra = String(meta ?? '').trim()
  if (!normalized) return source
  if (!MERMAID_TAGS.has(normalized)) return source
  const alias = ALIAS_TAGS.has(normalized)
  const declared = alias ? extra : `${tag}${extra ? ` ${extra}` : ''}`
  if (looksLikeMermaid(source)) return source
  if (declared && looksLikeMermaid(declared)) return `${declared}\n${source}`
  // 别名加一个不像声明的尾巴（```mermaid TD）时不做猜测，交给绘制层去判断。
  return alias ? source : `${declared}\n${source}`
}

/**
 * 手机端能不能画这块：图种是 flowchart/graph，且正文第一句就是 `flowchart TD` 这类
 * 声明（时序图等图种在这里被排除，仍是代码块）。
 */
export function isDrawableFlowchart(source, language, meta) {
  if (!shouldRenderDiagram(source, language, meta)) return false
  const tag = normalizeTag(language)
  if (tag && !FLOWCHART_TAGS.has(tag)) return false
  return looksLikeFlowchart(diagramSource(source, language, meta))
}

/** 正文里第一个内容行是否是 flowchart/graph 声明（可带方向，也可省略）。 */
export function looksLikeFlowchart(source) {
  const first = firstContentLine(source)
  if (!first) return false
  return /^(flowchart|graph)(\s|$)/i.test(first)
}
