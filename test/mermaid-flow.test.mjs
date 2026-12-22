/**
 * 流程图解析：模型回复里的 flowchart 源码要变成手机端能读的分层盒子。
 *
 * 断言分两层：结构层（节点 / 边 / 分层，与样式无关）和 rich-text 层（真的输出
 * 受控节点，不吐原始 HTML）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import { diagramSource, isDrawableFlowchart, shouldRenderDiagram } from '../lib/diagram.js'
import { flowchartNodes, layerize, parseFlowchart, parseNode } from '../lib/mermaid-flow.js'

function findNode(nodes, name) {
  for (const node of nodes || []) {
    if (node?.name === name) return node
    const found = findNode(node?.children, name)
    if (found) return found
  }
  return null
}

function collectText(nodes) {
  let value = ''
  for (const node of nodes || []) {
    if (node?.type === 'text') value += node.text
    else value += collectText(node?.children)
  }
  return value
}

function layerTexts(parsed) {
  const byId = new Map(parsed.nodes.map((node) => [node.id, node.text]))
  return parsed.layers.map((row) => row.map((id) => byId.get(id)))
}

test('节点形状与标签', () => {
  assert.deepEqual(parseNode('A[开始]'), { id: 'A', text: '开始', shape: 'rect' })
  assert.deepEqual(parseNode('B{是否通过}'), { id: 'B', text: '是否通过', shape: 'diamond' })
  assert.deepEqual(parseNode('C((结束))'), { id: 'C', text: '结束', shape: 'circle' })
  assert.deepEqual(parseNode('D(处理)'), { id: 'D', text: '处理', shape: 'round' })
  assert.deepEqual(parseNode('E["带 引号"]'), { id: 'E', text: '带 引号', shape: 'rect' })
  assert.deepEqual(parseNode('开始'), { id: '开始', text: '开始', shape: 'rect' })
  // 没有文本的节点用 id 兜底，不显示成空盒子。
  assert.deepEqual(parseNode('F'), { id: 'F', text: 'F', shape: 'rect' })
})

test('简单链路按顺序分层', () => {
  const parsed = parseFlowchart('flowchart TD\n  A[开始] --> B[读取] --> C[结束]')
  assert.ok(parsed)
  assert.equal(parsed.direction, 'TD')
  assert.deepEqual(layerTexts(parsed), [['开始'], ['读取'], ['结束']])
})

test('分支与边标签', () => {
  const parsed = parseFlowchart(
    ['flowchart TD', '  A[开始] --> B{通过?}', '  B -- 是 --> C[执行]', '  B -- 否 --> D[终止]'].join(
      '\n'
    )
  )
  assert.deepEqual(layerTexts(parsed), [['开始'], ['通过?'], ['执行', '终止']])
  const labels = parsed.edges.filter((edge) => edge.label).map((edge) => edge.label)
  assert.deepEqual(labels.sort(), ['否', '是'].sort())
})

test('管道写法与方向标记', () => {
  const parsed = parseFlowchart('graph LR\n  A -->|成功| B\n  A -->|失败| C')
  assert.equal(parsed.direction, 'LR')
  assert.deepEqual(parsed.edges.map((edge) => edge.label).sort(), ['失败', '成功'].sort())
  assert.deepEqual(layerTexts(parsed), [['A'], ['B', 'C']])
})

test('边标签带引号时去掉引号（mermaid 语法引号不该显示在界面上）', () => {
  const parsed = parseFlowchart('flowchart TD\n  B["包"] -->|"解压覆盖"| C["目录"]')
  assert.deepEqual(parsed.edges.map((edge) => edge.label), ['解压覆盖'])
})

test('多节点简写 A & B --> C 拆成两条边', () => {
  const parsed = parseFlowchart('flowchart TD\n  A[一] & B[二] --> C[三]')
  assert.equal(parsed.edges.length, 2)
  assert.deepEqual(layerTexts(parsed), [['一', '二'], ['三']])
})

test('成环不会死循环', () => {
  const layers = layerize(['A', 'B'], [
    { from: 'A', to: 'B' },
    { from: 'B', to: 'A' }
  ])
  assert.ok(layers.length <= 2)
})

test('非 flowchart 图种解析为 null', () => {
  assert.equal(parseFlowchart('sequenceDiagram\n  A->>B: hi'), null)
  assert.equal(parseFlowchart('这里是一段普通文字'), null)
})

test('subgraph / classDef 等排版行被忽略', () => {
  const parsed = parseFlowchart(
    [
      'flowchart TD',
      '  subgraph 一组',
      '  A[开始] --> B[结束]',
      '  end',
      '  classDef hot fill:#f00',
      '  class A hot'
    ].join('\n')
  )
  assert.equal(parsed.nodes.length, 2)
})

test('节点过多时放弃绘制（交给源码块）', () => {
  const lines = ['flowchart TD']
  for (let index = 0; index < 70; index += 1) {
    lines.push(`  N${index}[节点${index}] --> N${index + 1}[节点${index + 1}]`)
  }
  assert.equal(parseFlowchart(lines.join('\n')), null)
})

test('输出是受控 rich-text 节点，盒子与箭头都在', () => {
  const nodes = flowchartNodes('flowchart TD\n A[开始] --> B{通过?}', {
    flowWrap: 'margin:12px 0;',
    flowTable: 'width:100%;',
    flowCell: 'padding:0;',
    flowBox: 'border:1px solid #000;',
    flowLabel: 'font-size:11px;',
    flowArrow: 'text-align:center;'
  })
  assert.ok(nodes)
  assert.equal(nodes.name, 'div')
  // 两层 → 两张表、一个箭头。
  const tables = []
  const arrows = []
  for (const child of nodes.children) {
    if (child.name === 'table') tables.push(child)
    if (child.name === 'div' && child.attrs.style.includes('text-align:center')) arrows.push(child)
  }
  assert.equal(tables.length, 2)
  assert.equal(arrows.length, 1)
  assert.equal(collectText([tables[0]]), '开始')
  assert.equal(collectText([tables[1]]), '通过?')
  // 判断节点走虚线框，其余实线。
  const box = findNode(tables[1].children, 'div')
  assert.match(box.attrs.style, /border-style:dashed/)
})

test('源码里的 HTML 只当文本', () => {
  const nodes = flowchartNodes('flowchart TD\n A["<img src=x onerror=alert(1)>"] --> B[结束]', {
    flowWrap: '',
    flowTable: '',
    flowCell: '',
    flowBox: '',
    flowLabel: '',
    flowArrow: 'text-align:center;'
  })
  assert.ok(nodes)
  const text = collectText([nodes])
  assert.ok(text.includes('<img src=x onerror=alert(1)>'))
  assert.ok(text.includes('结束'))
  assert.equal(findNode([nodes], 'img'), null)
})

test('围栏识别：语言标记、裸围栏与图种排除', () => {
  assert.equal(isDrawableFlowchart('flowchart TD\n A-->B', 'mermaid', ''), true)
  assert.equal(isDrawableFlowchart('flowchart TD\n A-->B', '', ''), true)
  assert.equal(isDrawableFlowchart('A-->B', 'graph', 'TD'), true)
  assert.equal(isDrawableFlowchart('sequenceDiagram\n A->>B: hi', 'mermaid', ''), false)
  assert.equal(isDrawableFlowchart('const a = 1', 'js', ''), false)
  assert.equal(shouldRenderDiagram('sequenceDiagram\n A->>B: hi', 'mermaid', ''), true)
})

test('信息行里的方向补回正文', () => {
  assert.equal(diagramSource('A-->B', 'graph', 'TD'), 'graph TD\nA-->B')
  assert.equal(diagramSource('graph LR\nA-->B', 'graph', 'TD'), 'graph LR\nA-->B')
})
