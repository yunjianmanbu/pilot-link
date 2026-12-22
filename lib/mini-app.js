/**
 * 应用页面里的纯逻辑：把插件返回的首页数据整理成视图、把表单输入变成请求体。
 *
 * 为什么单拎一个文件：手机端不解析任何业务字段，只认插件给的「视图协议」，
 * 所以这一层能做到完全纯函数——不碰 uni、不碰网络、不碰主题，npm test 里直接跑。
 * 页面只负责把这里的输出画出来。
 *
 * 视图协议（插件首页返回值里可选出现的键）：
 * - summary: [{ label, value, tone? }]   顶部指标
 * - items:   [{ title, sub?, amount?, tone? }]  列表行，tone = in | out | adjust
 * - empty:   { title, hint? }            一条记录都没有时的空态
 * - options: { [fieldKey]: [{ value, label }] }  下拉候选（卡的列表、项目列表）
 * - hint:    一句话提示，例如「先开卡」
 * 别的键一律忽略，不认识的业务字段不进页面。
 */

/** 表单字段类型与电脑端 app-spec.ts 的窄协议一一对应，多一种就说明协议要改。
 * date 传 `YYYY-MM-DD`（不是时间戳也不是 Date），time 传 `HH:mm`（24 小时制），
 * switch 传 true/false。
 */
export const MINI_APP_FIELD_TYPES = [
  'text',
  'textarea',
  'number',
  'money',
  'select',
  'date',
  'time',
  // datetime = date + time 合成一个值（`YYYY-MM-DD HH:mm`）：预约、上门这类
  // 「哪天的几点」拆成两个字段，用户就会只填一边。
  'datetime',
  'switch',
  // 不画控件，值只来自行级预填（或 default）。
  'hidden',
  // image 是唯一「值不由用户手打」的字段：页面把相册或相机选来的图压成 jpeg
  // data URL 交给插件（报告单、票据、名片 → 电脑端 host.ai.vision）。
  // 它的必填、提交时机、行级预填与其它字段完全一样，不同的只有那个控件；
  // 做成字段类型而不是另一套上传通道，插件才不用为图片单独写一遍流程。
  'image'
]

/** 金额上限：一分不漏地转成分，超过这个数一定是用户填错了。 */
const MAX_MONEY_CENTS = 100_000_000_00
const MAX_NUMBER = 1_000_000

/** 一行最多带几个行内动作。
 *
 * 手机上再多了就点不准，也说明这个应用该拆成两个——列表行不是工具条。
 */
export const MAX_ITEM_ACTIONS = 3

/**
 * 视图协议允许的色调：in = 进账/正常，out = 支出/告警，adjust = 调账。
 * 写别的就当没写：tone 会直接当 class 用，不收敛等于让插件决定 DOM 的 class。
 * 与电脑端 app-host-page.ts 的 toneOf 同一白名单。
 */
const ITEM_TONES = ['in', 'out', 'adjust']

function toneOf(value) {
  const raw = str(value, 16)
  return ITEM_TONES.includes(raw) ? raw : ''
}

/** 一个动作最多预填几个字段：等于一个表单能声明的字段数（app.json 上限 10）。
 * 比字段数小就会让「十个字段的记录」改不全：超出的字段安静地空着，
 * 用户点保存就把旧值清掉了。与电脑端 MAX_PRESETS 同值。 */
const MAX_PRESETS = 10

/** 预填单值最多多少字符：与电脑端 PRESET_TEXT_MAX 同值。
 * 主诉/诊断这类插件本就收 400 字，预填时截到 64 字等于「打开编辑框
 * 发现后半句没了」，提交后旧值真的被截短。 */
const PRESET_TEXT_MAX = 400

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function str(value, max) {
  return text(value).slice(0, max)
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/
const DATETIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2}) ([01]\d|2[0-3]):([0-5]\d)$/

/**
 * 只认 `YYYY-MM-DD` 的日历日，并且必须是真实存在的一天。
 *
 * 不用 `new Date(raw)` 判断：`2026-02-30` 会被它自动进位成 3 月 2 日，
 * 于是「填错的日子」会静默变成另一天——登记类应用最不能接受的错。
 */
export function isDateString(value) {
  const match = DATE_PATTERN.exec(text(value))
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1900 || year > 2999) return false
  if (month < 1 || month > 12) return false
  if (day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

/** 本地日历日；按手机所在时区算，不能用 toISOString（那是 UTC，晚上会差一天）。 */
export function todayString(now = new Date()) {
  const date = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * 只认 24 小时制的 HH:mm。
 *
 * 与电脑端 app-spec.ts 的 TIME_PATTERN、宿主页的 isTimeString 同一判据：
 * 同一个时刻只能有一种写法，插件才能直接按字符串排序、算时段冲突。
 */
export function isTimeString(value) {
  return TIME_PATTERN.test(text(value))
}

/**
 * 只认 `YYYY-MM-DD HH:mm` 的本地时刻，日期部分还得是真实存在的一天。
 *
 * 与电脑端 app-spec.ts 的 DATETIME_PATTERN 同一判据；不带时区、不带秒，
 * 这样两串的字典序就是时间序，插件不用解析也不用换算时区。
 */
export function isDateTimeStamp(value) {
  const raw = text(value)
  const match = DATETIME_PATTERN.exec(raw)
  if (!match) return false
  return isDateString(`${match[1]}-${match[2]}-${match[3]}`)
}

/**
 * 把一个 datetime 拆成日期与时刻两段，给手机的两个 picker 用。
 *
 * 除了完整值，也认「只选了日期」或「只选了时刻」的半成品：用户先点日期再点时间，
 * 中间态必须还能显示已选的那一半，否则一点日期它就消失了。半成品提交时会被
 * buildBody 拦下（只认完整值）。
 */
export function splitDateTime(value) {
  const raw = text(value)
  if (isDateTimeStamp(raw)) return { date: raw.slice(0, 10), time: raw.slice(11) }
  if (isDateString(raw)) return { date: raw, time: '' }
  if (isTimeString(raw)) return { date: '', time: raw }
  return { date: '', time: '' }
}

/**
 * 日期 + 时刻拼回协议里那一个值。
 * 两段都在才是合法 datetime，否则原样返回已选的那一半（半成品，提交时会被拦下）。
 */
export function joinDateTime(date, time) {
  const day = text(date)
  const clock = text(time)
  const hasDay = isDateString(day)
  const hasClock = isTimeString(clock)
  if (hasDay && hasClock) return `${day} ${clock}`
  if (hasDay) return day
  if (hasClock) return clock
  return ''
}

/** 上下界写 `today` 时按「填写当天」算，与电脑端 app-spec.ts 的 BOUND_TODAY 同字。 */
const BOUND_TODAY = 'today'

/** today 参数归一：Date 或已经是 YYYY-MM-DD 的字符串都认。 */
function todayValueOf(today) {
  if (typeof today === 'string' && isDateString(today)) return today
  return todayString(today instanceof Date ? today : new Date())
}

/**
 * 字段上下界的实际值：写死的数字/日期原样返回，`today` 换成今天，没写返回 null。
 *
 * 电脑端宿主页里有一份同判据的 boundOf：两端不一致时，同一份 app.json
 * 会出现「电脑上能提交、手机上被拒」，这类不一致比不支持更伤人。
 */
export function boundOf(field, which, today) {
  const raw = field && typeof field === 'object' ? field[which] : undefined
  if (raw === undefined || raw === null || raw === '') return null
  if (raw === BOUND_TODAY) return todayValueOf(today)
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string' && isDateString(raw)) return raw
  // datetime 的上下界是完整时刻（app-spec.ts 的 parseBound 只收这种写法）。
  // 早先这里只放行纯日期，等于把 datetime 的 min/max 全丢了：既没有日历区间，
  // 也绕过了 buildBody 的「不能早于/晚于」校验，电脑上拦、手机上放行。
  if (typeof raw === 'string' && isDateTimeStamp(raw)) return raw
  return null
}

/**
 * 日期选择器的可选区间（uni picker 的 start / end）。
 *
 * 选择器只给「哪天能选」，拦截仍是 buildBody 的事：有的 ROM 忽略 start/end，
 * 不能把正确性托给控件。
 */
export function dateRange(field, today) {
  const start = boundOf(field, 'min', today)
  const end = boundOf(field, 'max', today)
  // 只取日期部分：picker 的 start/end 收 `YYYY-MM-DD`，把 `2026-01-01 08:00`
  // 整串塞进去在部分 ROM 上会让整个区间失效。
  return {
    start: typeof start === 'string' ? start.slice(0, 10) : '',
    end: typeof end === 'string' ? end.slice(0, 10) : ''
  }
}

/**
 * datetime 字段的日期 picker 能选到哪天：上下界是完整时刻，只取日期部分。
 * 时刻 picker 不限制——一天里的可选区间交给提交前的校验，做出来只会让
 * 「下午三点」这类常用时刻在部分 ROM 上选不到。
 */
export function datetimeDateRange(field, today) {
  const range = dateRange(field, today)
  return {
    start: range.start.length >= 10 ? range.start.slice(0, 10) : '',
    end: range.end.length >= 10 ? range.end.slice(0, 10) : ''
  }
}

/** 日期预填落在区间外时收敛到边界：宁可预填边界日，也不预填一个提交必被拒的值。 */
function clampDate(field, value, today) {
  const start = boundOf(field, 'min', today)
  const end = boundOf(field, 'max', today)
  if (typeof start === 'string' && value < start) return start
  if (typeof end === 'string' && value > end) return end
  return value
}

/** 时刻同理：只在插件给了写死的上下界时收敛，格式已在调用处校过。 */
function clampStamp(field, value, today) {
  const start = boundOf(field, 'min', today)
  const end = boundOf(field, 'max', today)
  if (typeof start === 'string' && start.length >= 16 && value < start) return start
  if (typeof end === 'string' && end.length >= 16 && value > end) return end
  return value
}

/** 下拉候选：app.json 里写死的优先，没写就用插件首页给的同名 options。 */
export function optionsForField(field, choices) {
  const own = Array.isArray(field?.options) ? field.options : []
  if (own.length) {
    return own
      .map((item) => ({
        value: str(item?.value, 64),
        label: str(item?.label, 80) || str(item?.value, 64)
      }))
      .filter((item) => item.value)
  }
  const provided = choices && typeof choices === 'object' ? choices[field?.key] : null
  if (!Array.isArray(provided)) return []
  return provided
    .map((item) => ({
      value: str(item?.value, 64),
      label: str(item?.label, 80) || str(item?.value, 64)
    }))
    .filter((item) => item.value)
}

/**
 * 打开表单时的初始值。
 *
 * 优先级：行级预填（点某一行带来的 id）> app.json 的 default > 页面自己的拟合。
 * 没写 default 时的拟合：
 * - select 选第一项（候选通常就是「我要的那张卡」）；
 * - date 默认今天：登记、记账、随访九成是当天；
 * - switch 默认关，因为它没有「没填」这个状态。
 */
export function initialValues(fields, choices, today, presets) {
  const values = {}
  const todayValue = todayString(today instanceof Date ? today : new Date(today ?? Date.now()))
  const init = presets && typeof presets === 'object' ? presets : {}
  for (const field of Array.isArray(fields) ? fields : []) {
    const type = field?.type
    // 行级预填可能是个合法值（甚至是空串），有键就用它；只有没这个键才看 default。
    const fromPreset = init[field?.key]
    const preset = fromPreset !== undefined ? fromPreset : field?.default
    if (type === 'select') {
      const options = optionsForField(field, choices)
      const hit = options.find((item) => item.value === text(preset))
      if (hit) values[field.key] = hit.value
      // default 写空串 = 刻意不预选（性别、科室这种不该替用户猜的字段）；
      // 既没预填也没声明时才退回首项，那是「要选一张卡」这类必选资源。
      else if (preset === '') values[field.key] = ''
      // default 写了但候选里没有（候选是运行时才给的）：退回首项，而不是留一个空值。
      else values[field.key] = options[0]?.value ?? ''
    } else if (type === 'date') {
      // 预填日期要过同一套形状校验：插件写错一个 2 月 30 日，
      // 不能变成「看起来正常」的另一个日子，退回今天更诚实。
      // default: 'today' 与「没写」同义：都是预填当天。
      const start = isDateString(preset) ? text(preset) : todayValue
      values[field.key] = clampDate(field, start, todayValue)
    } else if (type === 'datetime') {
      // 不默认填「今天几点」：猜一个 09:00 会被当成用户确认过的时间发出去。
      // 只有插件写死的 default 合法时才预填，并收敛到声明区间内。
      const stamp = isDateTimeStamp(preset) ? text(preset) : ''
      values[field.key] = stamp ? clampStamp(field, stamp, todayValue) : ''
    } else if (type === 'switch') {
      values[field.key] = preset === true
    } else if (type === 'time') {
      // 时间不预填当前时刻：回填「昨天下午三点到店」时，预填一个现在的时间
      // 反而更容易错提交，用户得先删掉再选。
      values[field.key] = isTimeString(preset) ? text(preset) : ''
    } else {
      // 输入框只认字符串，而 default 可能是 number（如次数默认 1）：
      // 直接用 text() 会把数字悄悄变成空值，用户看到的是一个「没填」的表单。
      values[field.key] = typeof preset === 'number' || typeof preset === 'boolean' ? String(preset) : text(preset)
    }
  }
  return values
}

/**
 * 表单输入变成请求体。
 *
 * 三个约定，出错时宁可拒绝也不猜：
 * - money 只收元，转成分（整数）再发；带小数的分说明页面把元当分传了，拒绝。
 * - number 只收整数，且默认必须是正整数；signed 字段才允许负（调账、冲正）。
 * - 空值直接不发这个键，而不是发空字符串——插件据此区分「没填」和「填了空」。
 */
export function buildBody(fields, values, choices) {
  const body = {}
  const input = values && typeof values === 'object' ? values : {}
  for (const field of Array.isArray(fields) ? fields : []) {
    if (!field || typeof field.key !== 'string' || !field.key) continue
    if (!MINI_APP_FIELD_TYPES.includes(field.type)) continue
    const label = str(field.label, 40) || field.key
    const lowest = boundOf(field, 'min')
    const highest = boundOf(field, 'max')
    // 开关要先处理：它没有「空值」这个状态，关着就是 false。
    // 按「空值不发」的通用规则走，插件就分不清「用户关了」和「表单里没这一项」。
    if (field.type === 'switch') {
      body[field.key] = input[field.key] === true
      continue
    }
    // 图片的值是一整条 jpeg data URL（可达十几万字符），不能走下面的空白裁剪与
    // 400 字截断：截断后仍是一个合法字符串，插件拿到的却是半张图，而且没有人
    // 会报错。空值仍按「没填」处理，必填时当场拒绝。
    if (field.type === 'image') {
      const picked = typeof input[field.key] === 'string' ? input[field.key] : ''
      if (!picked) {
        if (field.required === true) return { error: `请选择「${label}」` }
        continue
      }
      body[field.key] = picked
      continue
    }
    const raw = text(input[field.key])
    if (!raw) {
      if (field.required === true) return { error: `请填写「${label}」` }
      continue
    }
    if (field.type === 'date') {
      if (!isDateString(raw)) return { error: `「${label}」要选一个日期` }
      // 区间按字符串比：`YYYY-MM-DD` 的字典序就是时间序。
      if (typeof lowest === 'string' && raw < lowest) {
        return { error: `「${label}」不能早于 ${lowest}` }
      }
      if (typeof highest === 'string' && raw > highest) {
        return { error: `「${label}」不能晚于 ${highest}` }
      }
      body[field.key] = raw
      continue
    }
    if (field.type === 'time') {
      // 时刻形状不规整就当场拒：插件要算时段冲突，一个 9:5 会让比较静默出错。
      if (!isTimeString(raw)) return { error: `「${label}」要选一个时间（HH:mm）` }
      body[field.key] = raw
      continue
    }
    if (field.type === 'datetime') {
      // 与 date/time 同一套形状判据：缺了时刻（只选了日期）也算没填完整，
      // 否则插件收到一个「只有日期」的值，会当成当地零点。
      if (!isDateTimeStamp(raw)) return { error: `「${label}」要选日期和时间（YYYY-MM-DD HH:mm）` }
      if (typeof lowest === 'string' && lowest.length >= 16 && raw < lowest) {
        return { error: `「${label}」不能早于 ${lowest}` }
      }
      if (typeof highest === 'string' && highest.length >= 16 && raw > highest) {
        return { error: `「${label}」不能晚于 ${highest}` }
      }
      body[field.key] = raw
      continue
    }
    if (field.type === 'select') {
      const options = optionsForField(field, choices)
      if (options.length && !options.some((item) => item.value === raw)) {
        return { error: `「${label}」不在可选项里，请重新选择` }
      }
      body[field.key] = raw
      continue
    }
    if (field.type === 'money') {
      const yuan = Number(raw)
      if (!Number.isFinite(yuan)) return { error: `「${label}」要填数字` }
      if (yuan < 0 && field.signed !== true) return { error: `「${label}」不能是负数` }
      if (typeof lowest === 'number' && yuan < lowest) {
        return { error: `「${label}」不能小于 ${lowest}` }
      }
      if (typeof highest === 'number' && yuan > highest) {
        return { error: `「${label}」不能大于 ${highest}` }
      }
      const cents = Math.round(yuan * 100)
      if (Math.abs(cents) > MAX_MONEY_CENTS) return { error: `「${label}」太大了` }
      // 0 默认算「没填」；插件写明下界允许 0（如 `min: 0`）时才当真。
      if (cents === 0 && !(typeof lowest === 'number' && lowest <= 0)) {
        return { error: `「${label}」不能是 0` }
      }
      body[field.key] = cents
      continue
    }
    if (field.type === 'number') {
      const value = Number(raw)
      if (!Number.isInteger(value)) return { error: `「${label}」要填整数` }
      if (value < 0 && field.signed !== true) return { error: `「${label}」不能是负数` }
      if (typeof lowest === 'number' && value < lowest) {
        return { error: `「${label}」不能小于 ${lowest}` }
      }
      if (typeof highest === 'number' && value > highest) {
        return { error: `「${label}」不能大于 ${highest}` }
      }
      if (Math.abs(value) > MAX_NUMBER) return { error: `「${label}」太大了` }
      if (value === 0 && !(typeof lowest === 'number' && lowest <= 0)) {
        return { error: `「${label}」不能是 0` }
      }
      body[field.key] = value
      continue
    }
    body[field.key] = str(raw, 400)
  }
  return { body }
}

/**
 * 行内动作的预填值只收标量。
 *
 * 不是严格主义：数组和对象进了 v-model 会被渲染成 `[object Object]`，
 * 用户看到一个能提交的假值，比字段空着更糟。全部转字符串是因为输入框
 * 拿回来的永远是字符串，`buildBody` 也只认字符串。
 */
function presetValues(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return {}
  const out = {}
  let count = 0
  for (const [key, value] of Object.entries(source)) {
    if (!key || key.length > 64 || count >= MAX_PRESETS) continue
    if (typeof value === 'boolean') out[key] = value
    else if (typeof value === 'number' && Number.isFinite(value)) out[key] = String(value)
    else if (typeof value === 'string') out[key] = str(value, PRESET_TEXT_MAX)
    else continue
    count += 1
  }
  return out
}

/**
 * 列表行自带的动作：点这一行就打开对应表单，并把这条记录的标识预填进去。
 *
 * 为什么需要：以前删一条记录要在「删除」表单里从最多 40 项的下来里找，
 * 记录一多就只能看到最近几条，看不到的那几条永远删不掉。
 * 指定了 `actionIds` 时扔掉未声明的动作——插件写错 id 时按钮不该出现，
 * 更不该点下去报「找不到动作」。
 */
function itemActions(source, actionIds) {
  const known = Array.isArray(actionIds)
    ? new Set(actionIds.filter((id) => typeof id === 'string' && id))
    : null
  return (Array.isArray(source) ? source : [])
    .map((action) => ({
      action: str(action?.action, 32),
      label: str(action?.label, 20),
      // 行级确认文案比动作级更具体（「删除张三这条登记？」），两者都有时优先它。
      confirm: str(action?.confirm, 120),
      values: presetValues(action?.values)
    }))
    .filter((action) => action.action && action.label && (!known || known.has(action.action)))
    .slice(0, MAX_ITEM_ACTIONS)
}

/** 列表行最多展开几条详情：再多就不是「一条记录」而是另一个页面了。 */
export const MAX_ITEM_FIELDS = 12

/**
 * 列表行自带的详情键值对：点开这一行看到的全部字段。
 *
 * 为什么需要：一行只有标题/副标题/金额三个位置，而一条记录常有 8 个字段
 * （患者登记：手机号、既往史、过敏史、诊断…）。塞不进去就只能不显示，
 * 用户记完再回头找就看不到了。
 *
 * label 与 value 都非空才保留：空白的一行只会把有用的内容挤下去。
 * 长度上限与电脑端 LIMIT.fieldLabel / fieldValue 同值，见 check-app-parity.mjs。
 */
function itemFields(source) {
  if (!Array.isArray(source)) return []
  const out = []
  for (const field of source) {
    if (!field || typeof field !== 'object') continue
    const label = str(field.label, 20)
    const value = str(field.value, 200)
    if (!label || !value) continue
    out.push({ label, value })
    if (out.length >= MAX_ITEM_FIELDS) break
  }
  return out
}

/** 分组标题（如「12 月 3 日」）的长度上限：与电脑端 LIMIT.group 同值。 */
export const MAX_GROUP_LENGTH = 40

/**
 * 列表搜索：标题、副标题、金额都参与匹配，忽略大小写与首尾空白。
 *
 * 为什么在手机端过滤而不是发给插件：
 * 插件首页只回一小批记录（多数应用就 20–40 条），再叫一次接口要等网络，
 * 而用户要找的往往就在已经拿到的这批里。真需要全量搜索时，应给插件加一个
 * 搜索路由，而不是把这儿做成一个假的分页器。
 */
export function filterItems(items, keyword) {
  const list = Array.isArray(items) ? items : []
  const needle = text(keyword).toLowerCase()
  if (!needle) return list
  // 展开区里的详情字段也参与匹配：用户记得住的往往是手机号或诊断，
  // 而那些只看标题根本搜不到。
  const fieldsOf = (item) =>
    Array.isArray(item?.fields) ? item.fields.flatMap((field) => [field?.label, field?.value]) : []
  return list.filter((item) =>
    [item?.title, item?.sub, item?.amount, ...fieldsOf(item)].some(
      (field) => typeof field === 'string' && field.toLowerCase().includes(needle)
    )
  )
}

/** 首页数据 → 页面要画的三块内容，多余的键丢掉。 */
export function normalizeHome(payload, actionIds) {
  const record = payload && typeof payload === 'object' ? payload : {}
  const summary = (Array.isArray(record.summary) ? record.summary : [])
    .map((item) => ({
      label: str(item?.label, 40),
      value: str(item?.value, 40),
      tone: toneOf(item?.tone)
    }))
    .filter((item) => item.label && item.value)
  const items = (Array.isArray(record.items) ? record.items : [])
    .map((item) => ({
      // id 只为行内动作存在：不渲染，只用来让「删除」知道删哪一条。
      id: str(item?.id, 64),
      title: str(item?.title, 120),
      sub: str(item?.sub, 200),
      amount: str(item?.amount, 40),
      tone: toneOf(item?.tone),
      // 分组标题：记录多时靠它分段（patient-intake 用就诊日期）。
      // 空串表示「不分段」，与旧插件行为一致。
      group: str(item?.group, MAX_GROUP_LENGTH),
      // 展开后看到的全部字段：三行位置装不下的内容都在这儿。
      fields: itemFields(item?.fields),
      actions: itemActions(item?.actions, actionIds)
    }))
    .filter((item) => item.title)
  const choices = {}
  const source = record.options && typeof record.options === 'object' ? record.options : {}
  for (const [key, value] of Object.entries(source)) {
    if (!key || !Array.isArray(value)) continue
    choices[key] = optionsForField({ key, options: value }, null)
  }
  const emptySource = record.empty && typeof record.empty === 'object' ? record.empty : {}
  return {
    summary,
    items,
    choices,
    empty: { title: str(emptySource.title, 60), hint: str(emptySource.hint, 200) },
    hint: str(record.hint, 200),
    // `more: true` 是插件说「后面还有」的唯一方式。没写就当没有下一页，
    // 所以旧插件不需要改一行，行为与以前完全一致。
    more: record.more === true,
    // `total` 只用来写「共 N 条」，不给就不显示数字，不拿已加载条数冒充总数。
    total: (() => {
      const value = Number(record.total)
      return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0
    })()
  }
}

/**
 * 追加一页：只有 items 累加，其余键（汇总/候选/空态/提示）以新一页为准。
 *
 * 为什么汇总不累加：插件返回的 summary 是「当前的全量统计」而不是「这一页的统计」，
 * 两页相加会变成用户看不懂的数。
 */
export function mergeHome(previous, next, actionIds) {
  const base = previous && typeof previous === 'object' ? previous : null
  const fresh = normalizeHome(next, actionIds)
  if (!base) return fresh
  return {
    ...fresh,
    items: [...(Array.isArray(base.items) ? base.items : []), ...fresh.items]
  }
}

/**
 * `apps.list` 的返回值 → 列表页要画的内容。
 *
 * 三样都透传：apps 画卡片；available 说明「电脑端还没打开工作区」，
 * 这时列表是空的但不是没装；hint 是电脑端的原话，比手机端自己猜一句更准。
 */
/** logo 底色：同一个应用每次进来颜色一致，不随列表顺序或深浅主题变。 */
const LOGO_TINTS = ['#3b82f6', '#8b5cf6', '#ec4899', '#f59e0b', '#10b981', '#06b6d4']

/**
 * 头像里的字：优先 app.json 的 icon（网页端算好的 emoji 或短词），
 * 没设就用名字首字——每张卡都要有个方块，不能空着。
 */
export function appLogoGlyph(app) {
  const icon = str(app?.icon, 16)
  if (icon) return [...icon].slice(0, 4).join('')
  const title = str(app?.title, 40)
  return title ? [...title][0] : '?'
}

/** 头像底色的稳定取值：按 id 哈希，不用随机数，否则每次进页面颜色都跳。 */
export function appLogoColor(id) {
  const key = String(id ?? '')
  let hash = 0
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0
  }
  return LOGO_TINTS[hash % LOGO_TINTS.length]
}

export function normalizeAppList(payload) {
  const record = payload && typeof payload === 'object' ? payload : {}
  const apps = (Array.isArray(record.apps) ? record.apps : [])
    .map((item) => ({
      id: str(item?.id, 64),
      title: str(item?.title, 40),
      description: str(item?.description, 200),
      enabled: item?.enabled !== false,
      // 旧版电脑端不发 type：一律当小程序，与改名前行为一致。
      type: item?.type === 'web' ? 'web' : 'mini',
      // 绑定了链接的应用（H5 / 网关地址）：入口点开就直接加载这个地址。
      // 长度上限与电脑端 app-spec.ts 的 MAX_APP_URL_CHARS 一致，超了截断而不是丢弃。
      url: str(item?.url, 500),
      // 电脑端已经把图片读成 data URL，这里只透传不重编码。
      icon: str(item?.icon, 16),
      iconData: str(item?.iconData, 200000),
      actions: (Array.isArray(item?.actions) ? item.actions : [])
        .map((label) => str(label, 40))
        .filter(Boolean)
        .slice(0, 8)
    }))
    .filter((item) => item.id && item.title)
  return {
    apps,
    available: record.available !== false,
    hint: str(record.hint, 200)
  }
}

/** 自动刷新的最短间隔：与 app-spec.ts 的 MIN_REFRESH_SECONDS 同一个数。 */
export const MIN_REFRESH_SECONDS = 5

/** 一次取多少条（app.json 没写 home.pageSize 时用这个）。 */
export const PAGE_SIZE = 20

/** 单次最多取多少条：与 app-spec.ts 的 MAX_APP_PAGE_SIZE 同一个数。 */
export const MAX_PAGE_SIZE = 100

/** 搜索词长度上限：与电脑端宿主页的 KEYWORD_MAX 同一个数。 */
export const KEYWORD_MAX = 40

/**
 * 首页的请求体。
 *
 * 三件事：
 * - 总是带 `limit`，让插件知道页大小，而不是自己拍一个数；
 * - `offset` 只在翻页时出现，第一页不带（插件把「没有 offset」当 0 看）；
 * - `keyword` 只在应用声明了 `home.search: true` 时才发：没声明的插件
 *   不认这个参数，发了也不会生效，而客户端会误以为搜到了全量。
 */
export function homeBody(home, options) {
  const source = home && typeof home === 'object' ? home : {}
  const body = source.body && typeof source.body === 'object' ? { ...source.body } : {}
  body.limit = pageSizeOf(source)
  const offset = Number(options && options.offset)
  if (Number.isFinite(offset) && offset > 0) body.offset = Math.trunc(offset)
  const keyword = str(options && options.keyword, KEYWORD_MAX)
  if (source.search === true && keyword) body.keyword = keyword
  return body
}

/** app.json 的 home.pageSize → 每次取多少条，写超了按上限，不写按默认。 */
export function pageSizeOf(home) {
  const declared = Number(home && home.pageSize)
  if (!Number.isFinite(declared) || declared <= 0) return PAGE_SIZE
  return Math.min(MAX_PAGE_SIZE, Math.trunc(declared))
}

/**
 * app.json 的 `refreshSeconds` → 定时器毫秒数，0 表示不自动刷新。
 *
 * 两端必须同一判据：电脑端宿主页有一份同值的 `refreshDelay`，否则同一份
 * app.json 在手机上每 5 秒刷、电脑上每 1 秒刷，插件的数据库先被打垮。
 */
export function refreshDelay(seconds) {
  const value = Number(seconds)
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.max(MIN_REFRESH_SECONDS, Math.floor(value)) * 1000
}

/**
 * 幂等键：同一个表单从打开到提交成功只用这一个。
 * 网络超时后用户再点一次，插件会认出是同一次操作，不会重复扣款。
 */
export function newRequestId(now = Date.now(), random = Math.random) {
  const stamp = Number.isFinite(now) ? Math.floor(now).toString(36) : '0'
  const noise = Math.floor(Math.abs(Number(random()) || 0) * 36 ** 4)
    .toString(36)
    .padStart(4, '0')
  return `m${stamp}${noise}`
}
