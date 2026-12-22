// 应用详情页：字段类型必须与 lib/mini-app.js 的 MINI_APP_FIELD_TYPES 一一对应。
//
// 少一个渲染分支的后果不是「报错」，而是静默掉进最后的文本输入框：日期被当文本手填、
// 开关被当文本框，用户看着像坏了但页面不报错。所以这里直接对着模板源码断言分支存在。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { MINI_APP_FIELD_TYPES } from '../lib/mini-app.js'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'pages', 'apps', 'detail.vue'), 'utf8')

test('每种字段类型都有专属渲染分支，一个都不许落到最后的文本框', () => {
  // text / number / money 共用同一个输入框分支，靠 inputType(field) 分键盘：
  // 文本要全键盘，数字与金额要数字键盘。它也是其他类型的兜底。
  const inputFamilies = ['text', 'number', 'money']
  // hidden 是唯一不该有控件的类型：值只来自行级预填，画出来等于把内部 id 甩给用户。
  const withoutControl = ['hidden']
  for (const type of MINI_APP_FIELD_TYPES) {
    if (inputFamilies.includes(type) || withoutControl.includes(type)) continue
    assert.ok(source.includes(`field.type === '${type}'`), `字段类型 ${type} 没有渲染分支`)
  }
  // 不画控件不等于不提交：hidden 必须被 visibleFields 挡在渲染前，值随 buildBody 发出。
  assert.ok(source.includes("field.type !== 'hidden'"), 'hidden 字段要在渲染前被过滤掉')
  assert.ok(
    source.includes('v-for="field in visibleFields(formAction)"'),
    '表单字段要过 visibleFields，否则 hidden 会掉进文本框兜底'
  )
  assert.ok(source.includes('inputType(field)'), '数字/金额要走数字键盘，不能都开全键盘')
  // 数字与金额先按类型分档，其余（含 text）一律兜底全键盘；
  // text 只在此基础上叠一个 input 修饰（tel / idcard / digit）。
  assert.ok(
    source.includes("if (field.type === 'number') return field.signed ? 'text' : 'number'"),
    'number 要用数字键盘，带负号的退回全键盘'
  )
  assert.ok(
    source.includes("if (field.type === 'money') return field.signed ? 'text' : 'digit'"),
    'money 要用带小数点的数字键盘'
  )
  assert.ok(
    source.includes("const mode = field.type === 'text' ? field.input || 'text' : 'text'"),
    'text 要按 input 修饰选键盘，其余类型兜底全键盘'
  )
})

test('日期时间是一个值、两个控件：日历选日、时钟选时刻', () => {
  // 手机上没有能一次选完的控件，拆两个 picker；两边的结果拼回一个
  // `YYYY-MM-DD HH:mm` 再提交，插件才能直接比较。
  assert.ok(source.includes("field.type === 'datetime'"), 'datetime 要有自己的渲染分支')
  assert.ok(source.includes("@change=\"onPickDateTime(field, $event, 'date')\""), '日期半边要接进 datetime')
  assert.ok(source.includes("@change=\"onPickDateTime(field, $event, 'time')\""), '时刻半边要接进 datetime')
  assert.ok(source.includes('splitDateTime'), '要复用 mini-app.js 的拆分函数')
  assert.ok(source.includes('joinDateTime'), '要复用 mini-app.js 的拼回函数')
  assert.ok(
    source.includes("return field?.type === 'datetime' ? datetimeDateRange(field) : dateRange(field)"),
    'datetime 的日历区间要走 datetimeDateRange，否则插件写的区间被丢掉'
  )
})

test('日期用日历选择器，开关用原生开关', () => {
  assert.ok(source.includes('mode="date"'), '日期字段要用日历，不能让人手敲 YYYY-MM-DD')
  assert.ok(source.includes('@change="onPickDate(field, $event)"'))
  assert.ok(source.includes('<switch'), '开关字段要用 uni 的 switch')
  assert.ok(source.includes('@change="onToggle(field, $event)"'))
  // 开关的初始值必须跟着表单值走：写死 false 会让预填的 true 显示成关。
  assert.ok(source.includes(':checked="values[field.key] === true"'))
})

test('列表行自带动作，点行内按钮不触发行本身', () => {
  assert.ok(source.includes('v-for="act in item.actions"'), '列表行要能渲染插件给的行内动作')
  assert.ok(
    source.includes('@click.stop="openRowAction(act)"'),
    '行内动作要 stop 冒泡，否则会连带触发整行点击'
  )
  assert.ok(
    source.includes('initialValues(action.fields, this.view.choices, undefined, rowAction?.values)'),
    '行级动作要把这一条记录的预填值带进表单'
  )
})

test('row 动作只在行内出现，且从全量动作表里找得到', () => {
  // 底部按钮条画的是 actions；scope=row 的动作靠行级预填，摆在那里点开只会报「缺少标识」。
  assert.ok(
    /return this\.allActions\.filter\(\(action\) => action\.scope !== 'row'\)/.test(source),
    '底部按钮条要排除 row 动作'
  )
  // 但行内点击还要能找到那个动作：若从被过滤的 actions 里找，行内按钮会静默失效。
  assert.ok(
    /const action = this\.allActions\.find\(\(item\) => item\.id === rowAction\.action\)/.test(source),
    '行内动作要从全量动作表里查'
  )
  assert.ok(
    /return this\.allActions\.find\(\(action\) => action\.id === this\.formActionId\)/.test(source),
    '表单要能从全量动作表解析 row 动作，否则行内打开的表单不渲染'
  )
})

test('汇总卡也按 tone 上色，与电脑端一致', () => {
  // 不上色的话「这个月亏了」和「进账」长得一模一样，而插件只能靠这个字段表达好坏。
  assert.ok(source.includes(':class="item.tone"'), '汇总值要绑定 tone 类名')
  assert.ok(/\.summary-value\.in\b/.test(source), '汇总值的 in 色要有样式')
  assert.ok(/\.summary-value\.out\b/.test(source), '汇总值的 out 色要有样式')
  assert.ok(/\.summary-value\.adjust\b/.test(source), '汇总值的 adjust 色要有样式')
})

test('日期输入复用日历日校验，不自己再写一套', () => {
  assert.ok(source.includes('isDateString'), '页面要复用 mini-app.js 的日历日校验')
  assert.ok(source.includes("this.values[field.key] = raw === true || raw === 'true'"), '开关要认布尔的 true')
})

test('分组标题按「与前一条不同」画出，同一组只画一个', () => {
  // 没有分组时（app.json 不写 group）页面必须和以前一模一样：这是可选字段。
  assert.ok(source.includes('isGroupStart(item, index)'), '模板要按 isGroupStart 决定画不画标题')
  assert.ok(source.includes('class="row-group"'), '分组标题要有自己的样式钩子')
  assert.ok(/\.row-group \{[^}]*width: 100%/.test(source), '标题要撑满一整行，不能挤在 row-main 旁边')
  assert.ok(
    /const previous = this\.visibleItems\[index - 1\]\s*\n\s*return !previous \|\| previous\.group !== group/.test(source),
    '按与前一条比较，而不是去重：翻页后同一组不相邻就该重画'
  )
})

test('下拉刷新接在 scroll-view 上，且表单开着时不砸掉用户正在填的内容', () => {
  // 三个属性缺一个都不行：没有 refresher-enabled 不响应用户手势；
  // 没有 refresher-triggered 绑回状态，自带的加载圈会一直转不回去。
  assert.ok(source.includes(':refresher-enabled="true"'), '滚动区要开启下拉刷新')
  assert.ok(source.includes(':refresher-triggered="refreshing"'), '下拉刷新的转圈要绑回状态')
  assert.ok(source.includes('@refresherrefresh="onPullRefresh"'), '下拉手势要接到方法上')
  // 不静默放过：下拉没反应看起来像页面卡了，必须明说一句。
  assert.ok(
    /if \(this\.loading \|\| this\.submitting \|\| this\.formActionId\) \{\s*\n\s*uni\.showToast\(\{ title: t\('先完成或关闭表单再刷新'\)/.test(
      source
    ),
    '表单开着时下拉刷新要提示而不是默默不动'
  )
  // 无论成功失败都要把圈收回去，否则失败一次之后这个手势就永远卡着。
  const method = source.slice(source.indexOf('async onPullRefresh()'))
  assert.ok(/\} finally \{\s*\n\s*this\.refreshing = false/.test(method), '转圈要在 finally 里收回')
})

test('refreshSeconds 在页面上真跑起来，且离开页面要停', () => {
  // 协议里有这个键但没人消费，等于写了没人看：用户改了 app.json 会以为生效了。
  assert.ok(source.includes('refreshDelay'), '刷新间隔要复用 mini-app.js 的 refreshDelay')
  assert.ok(source.includes('startAutoRefresh'), '声明了 refreshSeconds 就要真起定时器')
  assert.ok(source.includes('clearInterval'), '定时器必须能停，否则每次 onShow 都堆一个')
  // 后台不能继续轮询：onHide / onUnload 都要清。
  assert.ok(/onHide\(\)\s*\{\s*this\.stopAutoRefresh\(\)/.test(source), 'onHide 要停掉定时器')
  assert.ok(/onUnload\(\)\s*\{\s*this\.stopAutoRefresh\(\)/.test(source), 'onUnload 要停掉定时器')
  // 正在填表时被刷掉，比数据晚几秒严重得多。
  assert.ok(
    /if \(this\.loading \|\| this\.submitting \|\| this\.formActionId \|\| this\.keyword\) return/.test(
      source
    ),
    '表单开着或有搜索词时不能自动刷新掉列表'
  )
  // 搜索词同时是刷新的开关：记录少到搜索框不再显示时必须一并清掉，
  // 否则「用户正在搜」这个状态会永久为真，刷新再也不回来。
  assert.ok(
    /if \(!this\.searchable && this\.keyword && this\.view\.items\.length <= 3\) this\.keyword = ''/.test(source),
    '搜索框隐藏时要清掉搜索词'
  )
})
