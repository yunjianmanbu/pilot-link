/**
 * flowchart / graph 源码 → 手机端 rich-text 节点（分层盒子图）。
 *
 * 为什么不是 mermaid：手机端 App 页面由 webview 渲染，rich-text 只吃 HTML 标签
 * 白名单（没有 svg），逻辑层也没有 DOM 可让 mermaid 量文字宽度做布局。真正的
 * mermaid 只能走 renderjs 把整个库（gzip 后 1.6 MB）打进 wgt，每次热更都要下载，
 * 代价按倍数计。分层盒子换来的是：零依赖、离线可用、两端跑同一套代码。
 *
 * 输出形态是一层一行盒子、层间一个箭头，判断节点用虚线框。模型写的
 * `A[开始] --> B{是否通过} -- 是 --> C[执行]` 会变成
 *
 *   开始
 *    ↓
 *   是否通过
 *    ↓ 是
 *   执行
 *
 * 只认 flowchart/graph 这一族（lib/diagram.js 已判定）；时序图、类图等回退成
 * 代码块，不做半成品。解析不出节点时返回 null，由调用方退回代码块。
 */

/** 一条边上允许出现的形状标记：长写法排在前面，避免被短写法先切一刀。 */
const EDGE_SOURCE = '(<-->|-\\.->|-\\.-|==>|===|-->|---|--o|--x|o--o|x--x)'

/** `A -- 标签 --> B` 这种夹在中间的标签，先归一化成 `A -->|标签| B`。 */
const LABELED_EDGE_RE =
  /(-{2,}|={2,}|-\.)\s*([^|><=\-[\]{}()]+?)\s*(-->|==>|-\.->|---|===|-\.-)/g

/** 形状包裹：从左到右匹配，先长后短（`[[` 必须在 `[` 之前）。 */
const SHAPES = [
  ['((', '))', 'circle'],
  ['([', '])', 'stadium'],
  ['[[', ']]', 'subroutine'],
  ['[(', ')]', 'cylinder'],
  ['{{', '}}', 'hexagon'],
  ['[/', '/]', 'lean'],
  ['[\\', '\\]', 'lean'],
  ['[', ']', 'rect'],
  ['(', ')', 'round'],
  ['{', '}', 'diamond'],
  ['>', ']', 'flag'],
  ['/', '/', 'lean']
]

/** 这些行只是排版指令或元数据，不影响结构。 */
const IGNORED_LINE_RE =
  /^(subgraph\b|end\b|direction\b|classDef\b|class\b|style\b|linkStyle\b|click\b|accTitle\b|accDescr\b|%%|;;)/i

/** 手机端最多画这么多节点：再多一屏放不下，也会拖慢 rich-text 渲染。 */
const MAX_NODES = 60

/** `<br>` / `<br/>` 在 mermaid 里是换行。 */
function splitBreaks(text) {
  return text.split(/<br\s*\/?>/i)
}

function stripQuotes(text) {
  const match = /^"(.*)"$/s.exec(text)
  return match ? match[1] : text
}

/**
 * 一个节点段 → 节点对象。段里可能带形状包裹、`:::class` 后缀与引号文本。
 * 返回 null 表示这一段不是节点。
 */
export function parseNode(raw) {
  const text = String(raw ?? '')
    .trim()
    .replace(/:::[\w-]+$/, '')
    .trim()
  if (!text) return null
  // id 到第一个包裹符号或空白为止；中文 id、数字 id 都允许。
  const match = /^([^\s[\](){}<>/\\|,;]+)\s*([\s\S]*)$/.exec(text)
  if (!match) return null
  const id = match[1]
  let body = (match[2] ?? '').trim()
  let shape = 'rect'
  for (const [open, close, name] of SHAPES) {
    if (
      body.length >= open.length + close.length &&
      body.startsWith(open) &&
      body.endsWith(close)
    ) {
      shape = name
      body = body.slice(open.length, body.length - close.length).trim()
      break
    }
  }
  const label = stripQuotes(body).trim()
  return { id, text: label || id, shape }
}

/**
 * 一条语句 → 节点段与边交替的序列。
 *
 * 先用 `A -- 是 --> B` → `A -->|是| B` 把中间标签归一化，再按边标记切成
 * `[node, edge, node, edge, node]`。边后面紧跟的 `|标签|` 归到那条边上。
 */
export function tokenize(statement) {
  const normalized = String(statement ?? '').replace(LABELED_EDGE_RE, '$3|$2|')
  const re = new RegExp(EDGE_SOURCE, 'g')
  const tokens = []
  let last = 0
  let match = re.exec(normalized)
  while (match) {
    tokens.push({ kind: 'node', text: normalized.slice(last, match.index) })
    tokens.push({ kind: 'edge', label: '', arrow: match[1] })
    last = match.index + match[0].length
    const label = /^\|([^|]*)\|/.exec(normalized.slice(last))
    if (label) {
      // `-->|"是"|` 的引号是 mermaid 语法的一部分，落到界面上不该看见。
      tokens[tokens.length - 1].label = stripQuotes(label[1].trim()).trim()
      last += label[0].length
    }
    match = re.exec(normalized)
  }
  tokens.push({ kind: 'node', text: normalized.slice(last) })
  return tokens
}

/**
 * 分层：最长的前驱链决定层号，`A --> B` 里 B 至少在 A 的下一层。
 *
 * 流程图允许成环，所以松弛轮次设上限（节点数），环只会让层号涨到上限，不会
 * 死循环；分层只保留有节点的层，视觉上仍是竖排。
 */
export function layerize(ids, edges) {
  const level = new Map(ids.map((id) => [id, 0]))
  for (let round = 0; round < ids.length; round += 1) {
    let changed = false
    for (const edge of edges) {
      const from = level.get(edge.from)
      const to = level.get(edge.to)
      if (from === undefined || to === undefined) continue
      if (to < from + 1) {
        level.set(edge.to, from + 1)
        changed = true
      }
    }
    if (!changed) break
  }
  const rows = []
  for (const id of ids) {
    const value = level.get(id) ?? 0
    if (!rows[value]) rows[value] = []
    rows[value].push(id)
  }
  return rows.filter((row) => row && row.length)
}

/**
 * 解析整块源码。
 *
 * 返回 `{ direction, nodes, edges, layers }`：nodes 按出现顺序、edges 带标签、
 * layers 是分层后的节点二维数组。首行不是 flowchart/graph 声明、一个节点都
 * 解析不出、或节点太多时返回 null。
 */
export function parseFlowchart(source) {
  const lines = String(source ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')

  // front matter（`---` 之间的 title/config）跳过，它不是流程内容。
  let start = 0
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---')
    if (end > 0) start = end + 1
  }

  let direction = ''
  const statements = []
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index].trim()
    if (!line) continue
    if (!direction) {
      const header = /^(flowchart|graph)(?:\s+(TD|TB|BT|RL|LR))?\s*;?\s*$/i.exec(line)
      if (header) {
        direction = (header[2] || 'TD').toUpperCase()
        continue
      }
      // 第一行有内容却不是声明：整块不是流程图。
      return null
    }
    if (IGNORED_LINE_RE.test(line)) continue
    for (const part of line.split(';')) {
      const statement = part.trim()
      if (statement) statements.push(statement)
    }
  }
  if (!direction) return null

  /** id → 节点；Map 保留插入顺序，层内排序就用它。 */
  const nodes = new Map()
  const edges = []

  const register = (node) => {
    if (!node) return null
    const existing = nodes.get(node.id)
    if (existing) {
      // 同一 id 后出现的文本更具体（`A[开始]` 之前可能只写了 `A`）。
      if (node.text !== node.id) existing.text = node.text
      if (node.shape !== 'rect') existing.shape = node.shape
      return existing
    }
    nodes.set(node.id, node)
    return node
  }

  for (const statement of statements) {
    const tokens = tokenize(statement)
    /** 上一个节点段里的全部 id：`A & B --> C` 要拆出两条边。 */
    let leftIds = null
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index]
      if (token.kind !== 'node') continue
      const ids = [
        ...new Set(
          token.text
            .split('&')
            .map(parseNode)
            .filter(Boolean)
            .map((node) => register(node).id)
        )
      ]
      const connector = tokens[index - 1]
      if (leftIds && leftIds.length && ids.length) {
        const label = connector && connector.kind === 'edge' ? connector.label : ''
        for (const from of leftIds) {
          for (const to of ids) {
            edges.push({ from, to, label })
          }
        }
      }
      leftIds = ids
    }
  }

  if (nodes.size === 0 || nodes.size > MAX_NODES) return null

  return {
    direction,
    nodes: [...nodes.values()],
    edges,
    layers: layerize([...nodes.keys()], edges)
  }
}

function textNodes(text) {
  // rich-text 的 text 节点里，`\n` 在 white-space:pre-wrap 下会换行。
  const pieces = splitBreaks(text)
  return pieces.map((piece, index) => ({ type: 'text', text: index === 0 ? piece : `\n${piece}` }))
}

function nodeBox(node, style) {
  let extra = ''
  if (node.shape === 'diamond') extra = 'border-style:dashed;'
  else if (node.shape === 'circle') extra = 'border-radius:999px;'
  else if (node.shape === 'round' || node.shape === 'stadium') extra = 'border-radius:16px;'
  else if (node.shape === 'hexagon' || node.shape === 'cylinder') extra = 'border-radius:4px;'
  return {
    name: 'div',
    attrs: { style: `${style.flowBox}${extra}` },
    children: textNodes(node.text)
  }
}

/**
 * 源码 → rich-text 节点数组；画不出来返回 null（调用方退回代码块）。
 *
 * `style` 是 markdown.js 按深浅色生成的那一套内联样式表。
 */
export function flowchartNodes(source, style) {
  if (!style || typeof style !== 'object') return null
  const parsed = parseFlowchart(source)
  if (!parsed) return null

  const byId = new Map(parsed.nodes.map((node) => [node.id, node]))
  /** 目标节点上方要显示入边标签：`是` / `否` 这些分支说明就靠它。 */
  const incoming = new Map()
  for (const edge of parsed.edges) {
    if (!edge.label) continue
    if (!incoming.has(edge.to)) incoming.set(edge.to, [])
    const list = incoming.get(edge.to)
    if (!list.includes(edge.label)) list.push(edge.label)
  }

  const children = []
  parsed.layers.forEach((row, rowIndex) => {
    if (rowIndex > 0) {
      // 层间只画一个箭头：分支说明（是 / 否）已经挂在各自目标节点上方，
      // 再写「×2」会和那两个标签重复。
      children.push({
        name: 'div',
        attrs: { style: style.flowArrow },
        children: [{ type: 'text', text: '↓' }]
      })
    }
    const cells = row.map((id) => {
      const node = byId.get(id)
      const labels = incoming.get(id) ?? []
      const cellChildren = []
      if (labels.length) {
        cellChildren.push({
          name: 'div',
          attrs: { style: style.flowLabel },
          children: [{ type: 'text', text: labels.join(' / ') }]
        })
      }
      cellChildren.push(nodeBox(node, style))
      return { name: 'td', attrs: { style: style.flowCell }, children: cellChildren }
    })
    children.push({
      name: 'table',
      attrs: { style: style.flowTable },
      children: [
        { name: 'tbody', attrs: {}, children: [{ name: 'tr', attrs: {}, children: cells }] }
      ]
    })
  })

  return { name: 'div', attrs: { style: style.flowWrap }, children }
}
