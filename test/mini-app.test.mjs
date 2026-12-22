// 应用视图层纯逻辑：表单输入 → 请求体，插件首页 → 页面数据。
// 这一层不做网络与渲染，出错只会因为协议理解错，所以用例都对着「协议条文」写。
import './locale-zh.mjs'

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  appLogoColor,
  appLogoGlyph,
  boundOf,
  buildBody,
  dateRange,
  datetimeDateRange,
  filterItems,
  homeBody,
  initialValues,
  isDateString,
  isDateTimeStamp,
  joinDateTime,
  MAX_GROUP_LENGTH,
  MINI_APP_FIELD_TYPES,
  mergeHome,
  newRequestId,
  normalizeAppList,
  normalizeHome,
  optionsForField,
  pageSizeOf,
  refreshDelay,
  splitDateTime
} from '../lib/mini-app.js'

const consumeFields = [
  { key: 'cardId', label: '卡', type: 'select', required: true },
  { key: 'projectId', label: '服务项目', type: 'select' },
  { key: 'cents', label: '金额（元）', type: 'money' },
  { key: 'times', label: '次数', type: 'number' },
  { key: 'note', label: '备注', type: 'text' }
]

const choices = {
  cardId: [
    { value: 'c1', label: '张三 · 500.00' },
    { value: 'c2', label: '李四 · 20 次' }
  ],
  projectId: [{ value: 'p1', label: '洗牙 · 120.00' }]
}

test('金额按元输入、按分提交，空字段不发键', () => {
  const { body, error } = buildBody(
    consumeFields,
    { cardId: 'c1', projectId: '', cents: '120.5', times: '', note: '   ' },
    choices
  )
  assert.equal(error, undefined)
  assert.deepEqual(body, { cardId: 'c1', cents: 12_050 })
})

test('必填为空、非整数、负数与 0 都当场拒绝', () => {
  assert.equal(buildBody(consumeFields, { cardId: '' }, choices).error, '请填写「卡」')
  assert.match(buildBody(consumeFields, { cardId: 'c1', times: '1.5' }, choices).error, /整数/)
  assert.match(buildBody(consumeFields, { cardId: 'c1', times: '-1' }, choices).error, /负数/)
  assert.match(buildBody(consumeFields, { cardId: 'c1', cents: '0' }, choices).error, /0/)
  // 调账才允许负数：signed 是 app.json 里的声明，不是页面猜的。
  const adjust = [{ key: 'cents', label: '金额', type: 'money', signed: true }]
  assert.deepEqual(buildBody(adjust, { cents: '-30' }).body, { cents: -3_000 })
  const signedTimes = [{ key: 'times', label: '次数', type: 'number', signed: true }]
  assert.deepEqual(buildBody(signedTimes, { times: '-2' }).body, { times: -2 })
})

test('字段上下界：数字不越界，日期 today 不充未来，下界允许 0 时 0 不再是「空」', () => {
  const fields = [
    { key: 'age', label: '年龄', type: 'number', min: 0, max: 150 },
    { key: 'visitDate', label: '就诊日期', type: 'date', min: '2020-01-01', max: 'today' },
    { key: 'fee', label: '诊察费', type: 'money', min: 0, max: 500 }
  ]
  // min: 0 是「不到一岁」这种真实值，不能被「不能是 0」误拦。
  assert.deepEqual(buildBody(fields, { age: '0', visitDate: '2020-01-01', fee: '0' }).body, {
    age: 0,
    visitDate: '2020-01-01',
    fee: 0
  })
  assert.match(buildBody(fields, { age: '151' }).error, /不能大于 150/)
  assert.match(buildBody(fields, { age: '-1' }).error, /负数/)
  assert.match(buildBody(fields, { fee: '500.5' }).error, /不能大于 500/)
  assert.match(buildBody(fields, { visitDate: '2019-01-01' }).error, /不能早于/)
  // 没写上下界的字段不被区间逻辑误伤。
  assert.deepEqual(buildBody([{ key: 'note', type: 'text' }], { note: '随便' }).body, { note: '随便' })
})

test('today 边界按传入的今天换算，将来日期当场拒绝', () => {
  const fields = [{ key: 'visitDate', label: '就诊日期', type: 'date', max: 'today' }]
  const day = '2026-12-03'
  assert.equal(boundOf(fields[0], 'max', day), day)
  assert.deepEqual(buildBody(fields, { visitDate: day }).body, { visitDate: day })
  // 「明天」写死会随机器日期过期，变成一条永远绿的空断言；按本机日历算。
  const tomorrow = new Date(Date.now() + 86_400_000)
  const future = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10)
  assert.match(buildBody(fields, { visitDate: future }).error, /不能晚于/)
  // 没写 today 的边界不能凭空造出一个今天。
  assert.equal(boundOf({ key: 'v', type: 'date' }, 'max', day), null)
})

test('日期选择器的可选区间只跟着 app.json 的 min/max 走', () => {
  const day = '2026-12-03'
  assert.deepEqual(dateRange({ key: 'd', type: 'date', max: 'today' }, day), { start: '', end: day })
  assert.deepEqual(
    dateRange({ key: 'd', type: 'date', min: '2020-01-01', max: '2026-12-31' }, day),
    { start: '2020-01-01', end: '2026-12-31' }
  )
  // 什么都没写时不限区间：不能给 picker 一个假下界把老日期藏掉。
  assert.deepEqual(dateRange({ key: 'd', type: 'date' }, day), { start: '', end: '' })
})

test('日期时间只收 YYYY-MM-DD HH:mm，日历部分必须真实存在', () => {
  assert.equal(isDateTimeStamp('2026-03-05 14:30'), true)
  assert.equal(isDateTimeStamp('2026-03-05T14:30'), false, '不收 ISO 的 T 写法')
  assert.equal(isDateTimeStamp('2026-03-05 14:30:00'), false, '不收秒')
  assert.equal(isDateTimeStamp('2026-02-30 09:00'), false, '假日期不能静默进位')
  assert.equal(isDateTimeStamp('2026-03-05'), false, '只有日期不是时刻')
  assert.equal(isDateTimeStamp(''), false)
})

test('日期时间拆成两段给两个控件，拼回时允许只填一半', () => {
  assert.deepEqual(splitDateTime('2026-03-05 14:30'), { date: '2026-03-05', time: '14:30' })
  // 用户先点日期、还没点时刻：那一半要能存下，否则点时间时日期已经被清掉。
  assert.deepEqual(splitDateTime('2026-03-05'), { date: '2026-03-05', time: '' })
  assert.deepEqual(splitDateTime('14:30'), { date: '', time: '14:30' })
  assert.deepEqual(splitDateTime(undefined), { date: '', time: '' })
  assert.equal(joinDateTime('2026-03-05', '14:30'), '2026-03-05 14:30')
  assert.equal(joinDateTime('2026-03-05', ''), '2026-03-05')
  assert.equal(joinDateTime('', '14:30'), '14:30')
  // 非法片段不进拼接：日历日不存在就不该拼出一个看似合法的值。
  assert.equal(joinDateTime('2026-02-30', '14:30'), '14:30')
})

test('datetime 的日历区间截成日期，不把完整时刻的 min/max 丢掉', () => {
  const day = '2026-12-03'
  assert.deepEqual(
    datetimeDateRange({ key: 'at', type: 'datetime', min: '2026-01-01 08:00', max: '2026-12-31 20:00' }, day),
    { start: '2026-01-01', end: '2026-12-31' }
  )
  assert.deepEqual(
    datetimeDateRange({ key: 'at', type: 'datetime', max: '2026-12-31 20:00' }, day),
    { start: '', end: '2026-12-31' }
  )
  // 纯日期上下界（today）也要能用，不能因为类型是 datetime 就丢掉。
  assert.deepEqual(datetimeDateRange({ key: 'at', type: 'datetime', max: 'today' }, day), {
    start: '',
    end: day
  })
  assert.deepEqual(datetimeDateRange({ key: 'at', type: 'datetime' }, day), { start: '', end: '' })
})

test('日期时间没填完就不让提交，填了原样发出去', () => {
  const fields = [
    { key: 'at', label: '上门时间', type: 'datetime', required: true, min: '2026-01-01 08:00' }
  ]
  assert.deepEqual(buildBody(fields, { at: '2026-03-05 14:30' }).body, { at: '2026-03-05 14:30' })
  // 半成品会变成「当天零点」这种插件没见过的值，宁可在手机上拦下。
  assert.match(buildBody(fields, { at: '2026-03-05' }).error, /要选日期和时间/)
  // 空值先报「必填」，与电脑端 buildBody 的判定顺序一致：两端提示不能分岔。
  assert.match(buildBody(fields, { at: '' }).error, /请填写/)
  assert.match(buildBody(fields, { at: '2025-12-31 09:00' }).error, /不能早于/)
})

test('datetime 没有 default 时预填空串，不替用户猜一个时刻', () => {
  const day = new Date('2026-12-03T09:00:00')
  const fields = [
    { key: 'at', label: '上门时间', type: 'datetime' },
    { key: 'pick', label: '取件时间', type: 'datetime', default: '2026-12-05 10:00' }
  ]
  const values = initialValues(fields, {}, day)
  // date 默认今天，datetime 不默认：猜一个 09:00 会被当成用户确认过的时间。
  assert.equal(values.at, '')
  assert.equal(values.pick, '2026-12-05 10:00')
})

test('app.json 的 default 比页面拟合优先，行级预填又比 default 优先', () => {
  const fields = [
    { key: 'times', label: '次数', type: 'number', default: 1 },
    { key: 'note', label: '备注', type: 'text', default: '常规洗牙' },
    { key: 'cardId', type: 'select', default: 'c2' },
    { key: 'followUp', type: 'switch', default: true },
    { key: 'visitDate', type: 'date', default: '2026-11-30', max: 'today' }
  ]
  const day = new Date('2026-12-03T09:00:00')
  // 没预填时按 default 来：金额、备注、下拉选项、开关、日期都不靠用户再填一次。
  assert.deepEqual(initialValues(fields, choices, day), {
    times: '1',
    note: '常规洗牙',
    cardId: 'c2',
    followUp: true,
    visitDate: '2026-11-30'
  })
  // 行级预填更具体：点「李四」那一行时用 c1 和它自己的备注，不能被 default 盖掉。
  assert.deepEqual(initialValues(fields, choices, day, { cardId: 'c1', note: '删除误录' }), {
    times: '1',
    note: '删除误录',
    cardId: 'c1',
    followUp: true,
    visitDate: '2026-11-30'
  })
})

test('select 的 default 写空串是「刻意不预选」，不能退回首项', () => {
  const fields = [{ key: 'sex', type: 'select', default: '', options: ['男', '女'].map((v) => ({ value: v, label: v })) }]
  assert.deepEqual(initialValues(fields), { sex: '' })
  // 没写 default 的 select 仍然选首项：卡、项目这类必选资源少点一次。
  assert.deepEqual(initialValues([{ key: 'sex', type: 'select' }], { sex: [{ value: '男', label: '男' }] }), {
    sex: '男'
  })
})

test('下拉只接受候选里的值，候选优先用首页给的同名 options', () => {  assert.deepEqual(
    optionsForField(consumeFields[0], choices).map((item) => item.value),
    ['c1', 'c2']
  )
  assert.match(buildBody(consumeFields, { cardId: 'nope' }, choices).error, /不在可选项里/)
  // app.json 自带 options 时以它为准，不被首页数据覆盖。
  const fixed = [{ key: 'cardId', type: 'select', options: [{ value: 'x', label: 'X' }] }]
  assert.deepEqual(optionsForField(fixed[0], choices), [{ value: 'x', label: 'X' }])
})

test('打开表单时下拉预选第一项，其余留空', () => {
  assert.deepEqual(initialValues(consumeFields, choices), {
    cardId: 'c1',
    projectId: 'p1',
    cents: '',
    times: '',
    note: ''
  })
})

test('预填值只覆盖对应字段，非法日期退回今天而不是变成另一天', () => {
  const fields = [
    { key: 'cardId', type: 'select' },
    { key: 'visitDate', type: 'date' },
    { key: 'followUp', type: 'switch' },
    { key: 'note', type: 'text' }
  ]
  const values = initialValues(
    fields,
    choices,
    new Date('2026-12-03T09:00:00'),
    { cardId: 'c2', visitDate: '2026-11-30', followUp: true, note: '复诊' }
  )
  assert.deepEqual(values, { cardId: 'c2', visitDate: '2026-11-30', followUp: true, note: '复诊' })

  // 2 月 30 日不存在：不能进位成 3 月 2 日。
  const bad = initialValues(fields, choices, new Date('2026-12-03T09:00:00'), { visitDate: '2026-02-30' })
  assert.equal(bad.visitDate, '2026-12-03')
  // 候选里没有的值不能预选成不存在的项。
  const miss = initialValues(fields, choices, undefined, { cardId: 'ghost' })
  assert.equal(miss.cardId, 'c1')
  // 开关只认真正的 true，字符串 'true' 不算（与 buildBody 的发值规则一致）。
  assert.equal(initialValues(fields, choices, undefined, { followUp: 'true' }).followUp, false)
})

test('首页数据只保留协议里的键，业务字段不进页面', () => {
  const view = normalizeHome({
    summary: [{ label: '储值余额', value: '¥500.00' }, { label: '', value: 'x' }],
    items: [{ title: '张三 · 消费', sub: '今天 · 消费', amount: '-120.00', tone: 'out', id: 'e1' }],
    options: { cardId: [{ value: 'c1', label: '张三' }], garbage: 'not-an-array' },
    empty: { title: '还没有卡', hint: '先开卡' },
    hint: '开卡后才能记账。',
    totals: { valueCents: 50_000 }
  })
  assert.deepEqual(view.summary, [{ label: '储值余额', value: '¥500.00', tone: '' }])
  assert.deepEqual(view.items, [
    { id: 'e1', title: '张三 · 消费', sub: '今天 · 消费', amount: '-120.00', tone: 'out', group: '', fields: [], actions: [] }
  ])
  assert.deepEqual(Object.keys(view.choices), ['cardId'])
  assert.deepEqual(view.empty, { title: '还没有卡', hint: '先开卡' })
  assert.equal(view.hint, '开卡后才能记账。')
  assert.equal(view.totals, undefined)
})

test('列表行自带详情：展开能看到标题装不下的字段', () => {
  const view = normalizeHome({
    items: [
      {
        id: 'p1',
        title: '张三 · 男 · 38岁',
        sub: '2026-12-03　咳嗽',
        fields: [
          { label: '手机号', value: '13800001111' },
          // 空 label 或空 value 的条目要丢掉：空白行只会把有用的挤下去。
          { label: '', value: '无标签' },
          { label: '过敏史', value: '' },
          { label: '诊断处理', value: '上呼吸道感染' }
        ]
      }
    ]
  })
  assert.deepEqual(view.items[0].fields, [
    { label: '手机号', value: '13800001111' },
    { label: '诊断处理', value: '上呼吸道感染' }
  ])
})

test('详情最多展开 12 条，乱写的内容不会进页面', () => {
  const many = Array.from({ length: 20 }, (_, index) => ({ label: `标签${index}`, value: String(index) }))
  const view = normalizeHome({ items: [{ title: 'x', fields: [...many, { label: '对象', value: {} }, 'not-an-object'] }] })
  assert.equal(view.items[0].fields.length, 12)
  assert.equal(view.items[0].fields[0].label, '标签0')
})

test('本地搜索也搜详情字段：手机号、诊断这些标题里没有的内容', () => {
  const items = [
    { title: '张三', sub: '2026-12-03 咳嗽', fields: [{ label: '手机号', value: '13800001111' }] },
    { title: '李四', sub: '2026-12-03 复诊', fields: [{ label: '诊断处理', value: '慢性咽炎' }] }
  ]
  assert.deepEqual(filterItems(items, '1380000').map((item) => item.title), ['张三'])
  assert.deepEqual(filterItems(items, '咽炎').map((item) => item.title), ['李四'])
  assert.equal(filterItems(items, '').length, 2)
})

test('列表行自带动作：预填这一条的标识，点一下就能删对记录', () => {
  const view = normalizeHome(
    {
      items: [
        {
          id: 'p1',
          title: '张三 · 2026-12-03',
          actions: [
            { action: 'delete', label: '删除', confirm: '删除张三这条登记？', values: { id: 'p1' } },
            // 插件写了不存在的动作：按钮不出现，否则点下去只会报「找不到动作」。
            { action: 'archive', label: '归档', values: { id: 'p1' } }
          ]
        }
      ]
    },
    ['delete']
  )
  assert.deepEqual(view.items[0].actions, [
    { action: 'delete', label: '删除', confirm: '删除张三这条登记？', values: { id: 'p1' } }
  ])
})

test('行内动作的预填值只收标量，且一行最多三个动作', () => {
  const view = normalizeHome(
    {
      items: [
        {
          title: '一条记录',
          actions: [
            { action: 'a', label: '一', values: { id: 'x', flag: true, n: 3, nested: { bad: 1 }, list: [1] } },
            { action: 'b', label: '二' },
            { action: 'c', label: '三' },
            { action: 'd', label: '四' }
          ]
        }
      ]
    },
    ['a', 'b', 'c', 'd']
  )
  assert.equal(view.items[0].actions.length, 3, '第四个动作在手机上点不准')
  assert.deepEqual(view.items[0].actions[0].values, { id: 'x', flag: true, n: '3' })
  assert.deepEqual(view.items[0].actions[1].values, {})
})

test('行内动作的预填值最多 10 个、单个不超过 400 字，与电脑端上限同值', () => {
  // 上限比表单字段数小，就会让「十个字段的记录」改不全：超出的字段安静地空着，
  // 用户点保存就把旧值清掉。400 字同插件的 textarea 上限，截短同样等于丢内容。
  const many = {}
  for (let index = 0; index < 12; index += 1) many[`k${index}`] = `v${index}`
  many.note = 'x'.repeat(600)
  const view = normalizeHome({
    items: [{ title: '一条记录', actions: [{ action: 'edit', label: '编辑', values: many }] }]
  })
  const values = view.items[0].actions[0].values
  assert.deepEqual(Object.keys(values), [
    'k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8', 'k9'
  ])
  assert.equal(values.k0, 'v0')
  // 第 11 个键开始丢弃：多出来的预填不会成为「表单里看不见的提交值」。
  assert.equal(values.k10, undefined)
})

test('预填的长文本不被截到 64 字，提交回去还是原文', () => {
  const long = '主诉：'.padEnd(300, '咳')
  const view = normalizeHome({
    items: [{ title: 't', actions: [{ action: 'edit', label: '编辑', values: { symptoms: long } }] }]
  })
  const presets = view.items[0].actions[0].values
  assert.equal(presets.symptoms.length, 300, '预填不能被截短，否则保存后旧值真被削掉')
  assert.ok(!presets.symptoms.includes('\u0000'))
  // 真超长时截到 400（不是 64）：插件 textarea 本身也只收 400 字。
  const overflow = normalizeHome({
    items: [{ title: 't', actions: [{ action: 'edit', label: '编辑', values: { note: 'y'.repeat(900) } }] }]
  })
  assert.equal(overflow.items[0].actions[0].values.note.length, 400)
})

test('hidden 字段不画控件，但它的值要随提交发出', () => {
  // 行内动作全靠它带记录标识：值进不了请求体，删除就永远「缺少记录标识」。
  const fields = [
    { key: 'id', label: '', type: 'hidden' },
    { key: 'note', label: '备注', type: 'text' }
  ]
  assert.deepEqual(buildBody(fields, { id: 'p1', note: '随访' }).body, { id: 'p1', note: '随访' })
  // 没预填时它是空值：不发这个键（不替插件编一个空串值）。
  assert.deepEqual(buildBody(fields, { note: '随访' }).body, { note: '随访' })
  // required 声明在 hidden 上没人能满足它，所以 app.json 不该这么写；
  // 真写了就得当场报错，而不是默默不提交。
  assert.deepEqual(buildBody([{ key: 'id', type: 'hidden', required: true }], {}).error, '请填写「id」')
  // 初始值照样按预填算：hidden 落进「其余类型」分支，转成字符串。
  assert.deepEqual(initialValues(fields, {}, new Date('2026-12-03'), { id: 'p9' }), {
    id: 'p9',
    note: ''
  })
})

test('没有声明动作 id 时行内动作照常保留（旧电脑端不发动作列表）', () => {
  const view = normalizeHome({
    items: [{ title: 't', actions: [{ action: 'delete', label: '删除', values: { id: 'x' } }] }]
  })
  assert.equal(view.items[0].actions.length, 1)
})

test('分组标题只收 40 字的纯文本，没写 group 就是空串（不分段）', () => {
  const view = normalizeHome({
    items: [
      { title: 'a', group: '2026-12-03' },
      { title: 'b' },
      // 对象写进 group 会被渲染成 [object Object]：宁可不画标题。
      { title: 'c', group: { day: 1 } },
      { title: 'd', group: 'x'.repeat(80) }
    ]
  })
  assert.deepEqual(
    view.items.map((item) => item.group),
    ['2026-12-03', '', '', 'x'.repeat(MAX_GROUP_LENGTH)]
  )
})

test('空返回值也不会让页面炸', () => {
  assert.deepEqual(normalizeHome(null), {
    summary: [],
    items: [],
    choices: {},
    empty: { title: '', hint: '' },
    hint: '',
    // 没声明就「没有下一页」：旧插件一行不改，行为与以前一致。
    more: false,
    total: 0
  })
})

test('应用列表透传类型与绑定链接，坏条目不会画成空卡片', () => {
  const list = normalizeAppList({
    apps: [
      { id: 'ledger', title: '储值台账', description: '记消费', enabled: false, actions: ['记消费', ''] },
      { id: 'report', title: '报表', type: 'web', actions: [] },
      { id: 'gate', title: '网关', type: 'web', url: 'https://gw.example.com/', actions: [] },
      { id: '', title: '没有 id' },
      { id: 'x', title: '  ' }
    ],
    available: true,
    hint: '',
    plugins: [{ id: 'garbage' }]
  })
  assert.deepEqual(list.apps, [
    // 旧电脑端不发 type 时一律当小程序，与改名前行为一致。
    { id: 'ledger', title: '储值台账', description: '记消费', enabled: false, type: 'mini', url: '', icon: '', iconData: '', actions: ['记消费'] },
    { id: 'report', title: '报表', description: '', enabled: true, type: 'web', url: '', icon: '', iconData: '', actions: [] },
    // 绑定了链接的应用：url 原样透传，入口点开就加载它。
    { id: 'gate', title: '网关', description: '', enabled: true, type: 'web', url: 'https://gw.example.com/', icon: '', iconData: '', actions: [] }
  ])
  assert.equal(list.available, true)
  assert.equal(list.plugins, undefined)
})

test('绑定链接超过 500 字只截断，不会整条丢掉', () => {
  const long = `https://example.com/${'a'.repeat(600)}`
  const list = normalizeAppList({ apps: [{ id: 'long', title: '长链接', url: long }] })
  assert.equal(list.apps.length, 1)
  assert.equal(list.apps[0].url.length, 500)
})

 test('logo 原样透传，图片 data URL 不被截断', () => {
  const data = `data:image/png;base64,${'A'.repeat(2000)}`
  const list = normalizeAppList({
    apps: [
      { id: 'clinic', title: '接诊', icon: '🩺', iconData: '' },
      { id: 'scan', title: '扫码', icon: 'icon.png', iconData: data }
    ]
  })
  assert.equal(list.apps[0].icon, '🩺')
  assert.equal(list.apps[1].iconData, data, '截断会把 data URL 变成一张坏图')
})

test('头像里的字：优先用 icon，没设就用名字首字', () => {
  assert.equal(appLogoGlyph({ id: 'a', title: '储值台账', icon: '💳' }), '💳')
  assert.equal(appLogoGlyph({ id: 'a', title: '储值台账' }), '储')
  assert.equal(appLogoGlyph({ id: 'a', title: '' }), '?')
  // emoji 是代理对，按码点切才不会被劈成半个字。
  assert.equal(appLogoGlyph({ id: 'a', title: 'x', icon: '🩺💊' }), '🩺💊')
})

test('头像底色按 id 稳定：同一应用换页不变色', () => {
  assert.equal(appLogoColor('ledger'), appLogoColor('ledger'))
  assert.match(appLogoColor('ledger'), /^#[0-9a-f]{6}$/)
  assert.equal(appLogoColor(undefined), appLogoColor(''))
})

test('电脑端没打开工作区时列表为空但要带上原因', () => {
  const list = normalizeAppList({ apps: [], available: false, hint: '电脑端还没有打开工作区' })
  assert.deepEqual(list.apps, [])
  assert.equal(list.available, false)
  assert.equal(list.hint, '电脑端还没有打开工作区')
  assert.deepEqual(normalizeAppList(null), { apps: [], available: true, hint: '' })
})

test('幂等键同一毫秒也靠随机位区分，且格式稳定', () => {
  const a = newRequestId(1_700_000_000_000, () => 0.1)
  const b = newRequestId(1_700_000_000_000, () => 0.9)
  assert.notEqual(a, b)
  assert.match(a, /^m[0-9a-z]{1,16}$/)
})

test('refreshSeconds 换算成定时器间隔：0 不刷新，太快抬到 5 秒', () => {
  assert.equal(refreshDelay(0), 0)
  assert.equal(refreshDelay(undefined), 0)
  assert.equal(refreshDelay(''), 0)
  assert.equal(refreshDelay(null), 0)
  assert.equal(refreshDelay(-3), 0)
  assert.equal(refreshDelay('abc'), 0)
  // 1 秒等于每页每秒戳一次插件，下限抬到 5 秒；这个数与电脑端同值。
  assert.equal(refreshDelay(1), 5000)
  assert.equal(refreshDelay(4), 5000)
  assert.equal(refreshDelay(5), 5000)
  // 已经够慢的原样保留，不顺手改插件写的值。
  assert.equal(refreshDelay(30), 30000)
  // 小数向下取整到整秒，避免 2.5 秒这种没人会想的节奏。
  assert.equal(refreshDelay(12.7), 12000)
})

test('总带 limit，offset 只在翻页时发，keyword 只在声明了 home.search 时发', () => {
  // 第一页：不带 offset，插件把「没有 offset」当 0 看。
  assert.deepEqual(homeBody({ body: { scope: 'mine' } }, {}), { scope: 'mine', limit: 20 })
  assert.deepEqual(homeBody({ pageSize: 50 }, { offset: 50 }), { limit: 50, offset: 50 })
  assert.deepEqual(homeBody({}, { offset: 0 }), { limit: 20 })
  // 没声明搜索的插件不认 keyword，发了也不会生效，却让客户端以为搜到了全量。
  assert.deepEqual(homeBody({}, { keyword: '张' }), { limit: 20 })
  assert.deepEqual(homeBody({ search: true }, { keyword: ' 张 ' }), { limit: 20, keyword: '张' })
  // 空关键词不占一个键：插件看到 keyword='' 会当成「有条件」，搜出零条。
  assert.deepEqual(homeBody({ search: true }, { keyword: '   ' }), { limit: 20 })
  // 拼出来的 body 不能回写 app.json：第二次调用还得从原带值出发。
  const home = { body: { scope: 'mine' } }
  homeBody(home, { offset: 20 })
  assert.deepEqual(home.body, { scope: 'mine' })
})

test('pageSize 越界与乱写都收敕到协议区间：默认 20，上限 100', () => {
  assert.equal(pageSizeOf({}), 20)
  assert.equal(pageSizeOf({ pageSize: 0 }), 20)
  assert.equal(pageSizeOf({ pageSize: -5 }), 20)
  assert.equal(pageSizeOf({ pageSize: 'abc' }), 20)
  assert.equal(pageSizeOf({ pageSize: 9999 }), 100)
  // 小数向下取整：插件写 20.9 不该变成 21 条。
  assert.equal(pageSizeOf({ pageSize: 20.9 }), 20)
})

test('翻页只累加 items，汇总以新一页为准（不相加）', () => {
  const merged = mergeHome(
    { items: [{ title: 'a' }], summary: [{ label: '今日', value: '1' }], more: true, total: 25 },
    { items: [{ title: 'b' }], summary: [{ label: '今日', value: '2' }], more: false }
  )
  // 只比标题：新一页的条目同样要过归一化，多余字段是 normalizeHome 的产物不是内容。
  assert.deepEqual(
    merged.items.map((item) => item.title),
    ['a', 'b']
  )
  // 但归一化必须真的作用到拼接进来的新条目上（否则第二页会缺 actions 而渲染不出按钮）。
  assert.deepEqual(merged.items[1].actions, [])
  // 汇总以新一页为准（不相加）：下一页的“今日 2”替掉“今日 1”。
  assert.deepEqual(
    merged.summary.map((row) => [row.label, row.value]),
    [['今日', '2']]
  )
  assert.equal(merged.more, false)
  // 没有上一页时按第一页处理，不能凭空造一个空 items。
  assert.deepEqual(
    mergeHome(null, { items: [{ title: 'x' }] }).items.map((item) => item.title),
    ['x']
  )
})

test('image 字段的值是整条 data URL：不截断、不裁剪，必填要拦住', () => {
  // 电脑端 app-host-page.ts 的 buildBody 对 image 单独开分支，原因一样：
  // 走通用的 400 字截断会得到一个「合法」的半个字符串，插件拿到半张图还不报错。
  assert.ok(MINI_APP_FIELD_TYPES.includes('image'), 'image 必须在字段类型白名单里')
  const fields = [
    { key: 'photo', label: '报告单照片', type: 'image', required: true },
    { key: 'note', label: '备注', type: 'text' }
  ]
  const dataUrl = 'data:image/jpeg;base64,' + 'A'.repeat(4000)
  const built = buildBody(fields, { photo: dataUrl, note: '复查' }, {})
  assert.ok(built.body, built.error)
  assert.equal(built.body.photo, dataUrl, 'data URL 必须原样发出')
  assert.equal(built.body.note, '复查')
  const missing = buildBody(fields, { note: '复查' }, {})
  assert.match(missing.error || '', /报告单照片/, '必填的图片没选要说清是哪个字段')
  const optional = buildBody([{ key: 'photo', label: '照片', type: 'image' }], {}, {})
  assert.deepEqual(optional.body, {}, '没选图的可选字段不发这个键')
})

test('tone 只认三个白名单值：插件乱写不会变成 DOM 类名', () => {
  const view = normalizeHome({
    items: [
      { title: 'a', tone: 'out' },
      { title: 'b', tone: 'adjust' },
      { title: 'c', tone: 'javascript:alert(1)' },
      { title: 'd', tone: 42 }
    ],
    summary: [{ label: '余额', value: '1', tone: 'in' }, { label: '笔数', value: '3', tone: 'nope' }]
  })
  assert.deepEqual(view.items.map((item) => item.tone), ['out', 'adjust', '', ''])
  assert.deepEqual(view.summary.map((item) => item.tone), ['in', ''])
})
