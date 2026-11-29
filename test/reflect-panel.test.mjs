/**
 * 设置页「反思」分区：手机端只做配置与阅读，判定与执行都在电脑端。
 *
 * 这里守四件事：
 * 1) store 的每个请求都走 companion 的 reflect.* 协议，离线时不发请求；
 * 2) 面板的问题域表与电脑端 `src/shared/reflect.ts` 同序同 id（两份表，靠测试兜住）；
 * 3) 间隔档位落在电脑端的 30 分钟 ~ 7 天范围内，且含默认的 12 小时；
 * 4) 授权码只写不读：面板里不显示已保存的密码，留空表示不修改。
 */

import './locale-zh.mjs'

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { readClient, readClientTree } from './client-source.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8')

const panel = read('components/reflect-panel/reflect-panel.vue')
// 发信邮箱与「哪些事发信」已从反思面板搬进设置 →「通知」：断言跟着代码走。
const notify = read('components/notify-panel/notify-panel.vue')
const store = read('store/index.js')
const settings = read('pages/settings/index.vue')
const evolution = read('pages/evolution/index.vue')
const locale = read('lib/locale-en.js')
// 拆仓后本仓库不含桌面端源码：读不到就跳过跨仓库一致性检查。
const protocol = readClientTree('src/main/companion')
const shared = readClient('src/shared/reflect.ts')
const skipCross =
  protocol != null && shared != null
    ? false
    : '独立仓库不含桌面端源码（pilot/pilot），跳过跨仓库一致性检查'

/** 取 store 里某个导出函数的函数体，用于断言它调了哪条协议。 */
function storeBody(name) {
  const start = store.indexOf(`export async function ${name}`)
  assert.notEqual(start, -1, `store 缺少 ${name}`)
  return store.slice(start, store.indexOf('\nexport ', start + 10))
}

test('store 的七个反思通道分别走电脑端协议', () => {
  for (const [fn, method] of [
    ['loadReflect', 'reflect.state'],
    ['saveReflectSettings', 'reflect.settings'],
    ['runReflectNow', 'reflect.now'],
    ['sendReflectTestMail', 'reflect.mail.test'],
    ['clearReflectReports', 'reflect.reports.clear'],
    ['loadReflectReport', 'reflect.report']
  ]) {
    const body = storeBody(fn)
    assert.ok(body.includes(`'${method}'`), `${fn} 没有调用 ${method}`)
    assert.ok(body.includes('isConnected()'), `${fn} 离线时没有先判断连接`)
  }
  // 结论三态：手机端也能标记，走单独的一条通道。
  const marking = storeBody('setReflectFindingStatus')
  assert.ok(marking.includes("'reflect.finding'"), '三态标记没有调用 reflect.finding')
  assert.ok(marking.includes('isConnected()'), '三态标记离线时没有先判断连接')
})

test('断言手机端不自行执行反思，只发请求', () => {
  // 反思要读写工作区、调用模型，手机端不该自己拼提示词或写报告文件。
  assert.ok(!panel.includes('reflectEnabled'), '面板不应自己拼设置字段名')
  assert.ok(panel.includes('loadReflect'), '面板首次进入要拉状态')
  assert.ok(notify.includes('syncMailDraft'), '通知面板要把电脑端邮件配置灌进草稿')
  assert.ok(!panel.includes('saveMail'), '反思面板不应再保留邮箱保存逻辑')
})

test('问题域表与电脑端同序同 id', { skip: skipCross }, () => {
  const desktopIds = [...shared.matchAll(/id: '([a-z-]+)'/g)].map((match) => match[1])
  // 只取 REFLECT_TOPICS 这一块：文件里还有证据类别表与三态表，形状相同。
  const block = panel.slice(
    panel.indexOf('export const REFLECT_TOPICS = ['),
    panel.indexOf('export const REFLECT_EVIDENCE_LABELS')
  )
  const phoneIds = [...block.matchAll(/\{ id: '([a-z-]+)', label:/g)].map((match) => match[1])
  assert.ok(desktopIds.length >= 8, '电脑端问题域少于预期')
  assert.deepEqual(phoneIds, desktopIds.slice(0, phoneIds.length), '手机端问题域顺序或 id 与电脑端不一致')
  assert.equal(phoneIds.length, 8, '手机端问题域数量变了')
})

test('证据类别表与电脑端同序同 id', { skip: skipCross }, () => {
  const desktopBlock = shared.slice(
    shared.indexOf('REFLECTION_EVIDENCE_LABELS: Record<ReflectionEvidenceKind'),
    shared.indexOf('export interface ReflectionTopic')
  )
  const desktopIds = [...desktopBlock.matchAll(/^\s{2}([a-z]+): \{ zh:/gm)].map((match) => match[1])
  const phoneBlock = panel.slice(
    panel.indexOf('export const REFLECT_EVIDENCE_LABELS = ['),
    panel.indexOf('export const FINDING_STATUS_OPTIONS')
  )
  const phoneIds = [...phoneBlock.matchAll(/\{ id: '([a-z]+)', label:/g)].map((match) => match[1])
  assert.ok(desktopIds.length >= 7, '电脑端证据类别少于预期')
  assert.deepEqual(phoneIds, desktopIds, '手机端证据类别顺序或 id 与电脑端不一致')
})

test('结论三态与电脑端 ReflectionFindingStatus 一致', { skip: skipCross }, () => {
  const desktop = shared.match(/export type ReflectionFindingStatus = (.+)/)?.[1] || ''
  const desktopIds = [...desktop.matchAll(/'([a-z]+)'/g)].map((match) => match[1])
  const phoneBlock = panel.slice(panel.indexOf('export const FINDING_STATUS_OPTIONS = ['))
  const phoneIds = [...phoneBlock.slice(0, phoneBlock.indexOf(']')).matchAll(/\{ id: '([a-z]+)', label:/g)].map(
    (match) => match[1]
  )
  assert.deepEqual(phoneIds, desktopIds, '手机端三态与电脑端不一致')
})

test('问题域、触发来源、严重度都有英文翻译', () => {
  for (const label of [
    '会话压缩漂移',
    '存储性能',
    '页面设计合理性',
    '项目结构合理性',
    '代码优化',
    '执行效率',
    '输出质量',
    '交互体验',
    '手动触发',
    '运行失败触发',
    '高',
    '中',
    '低',
    '待处理',
    '已处理',
    '不打算做',
    '本轮未提问：{v1}',
    '{v1}（缺{v2}）',
    '运行记录（步数 / token / 失败）',
    '阶段耗时与审批等待',
    '用户评分或校验结果',
    '上下文压缩痕迹',
    '本地存储体积',
    '自检代码事实',
    '界面事实（组件规模 / 界面反馈）'
  ]) {
    assert.ok(locale.includes(`"${label}":`), `英文词典缺少「${label}」`)
  }
})

test('定时方式默认按版本，且下发的版本基线可直接阅读', { skip: skipCross }, () => {
  // 共享层的粒度归一：认不出来的值（含旧默认）一律归到 version。
  assert.ok(
    /normalizeReflectionScheduleMode[\s\S]{0,200}?return 'version'/.test(shared),
    '共享层默认不再是按版本',
  )
  for (const mode of ['version', 'interval', 'daily']) {
    assert.ok(panel.includes(`chooseScheduleMode('${mode}')`), `手机端没有「${mode}」分段`)
  }
  // 版本模式的基线是「上一次反思时的应用版本」，由电脑端下发。
  assert.ok(panel.includes('settings.lastVersion'), '版本基线没有读下发的 lastVersion')
  for (const label of ['按版本', '版本基线', '上次反思 v{v1}', '还没有基线']) {
    assert.ok(locale.includes(`"${label}":`), `英文词典缺少「${label}」`)
  }
})

test('间隔档位在电脑端允许范围内，且包含默认的 12 小时', {
  skip: skipCross
}, () => {
  // 电脑端写的是 `60 * 24 * 7` 这样的算式，逐项相乘求值即可（不用 eval）。
  const product = (expr) =>
    String(expr)
      .split('*')
      .reduce((total, part) => total * Number(part.trim()), 1)
  const constant = (name) =>
    product(shared.match(new RegExp(`${name}\\s*=\\s*([\\d\\s*+]+)`))?.[1])
  const min = constant('REFLECTION_INTERVAL_MIN_MINUTES')
  const max = constant('REFLECTION_INTERVAL_MAX_MINUTES')
  const fallback = constant('REFLECTION_INTERVAL_DEFAULT_MINUTES')
  assert.ok(min > 0 && max > min, '读不到电脑端的间隔上下限')
  const minutes = [...panel.matchAll(/\{ minutes: (\d+), label:/g)].map((m) => Number(m[1]))
  assert.ok(minutes.length >= 5, '间隔档位少于预期')
  for (const value of minutes) {
    assert.ok(value >= min && value <= max, `${value} 分钟超出 ${min}~${max}`)
  }
  assert.ok(minutes.includes(fallback), `缺少电脑端默认的 ${fallback} 分钟档`)
  assert.deepEqual([...minutes].sort((a, b) => a - b), minutes, '间隔档位应按升序排列')
})

test('授权码只写不读，留空表示不修改', () => {
  assert.ok(notify.includes('smtpPassword: \'\''), '草稿里的授权码必须留空')
  assert.ok(notify.includes('if (password) patch.smtpPassword = password'), '留空时不应提交授权码')
  assert.ok(notify.includes('settings.hasPassword'), '要能提示「已保存」')
  assert.ok(notify.includes('secretVisible'), '授权码要能临时显示')
  assert.ok(
    notify.includes(':password="!secretVisible"'),
    '授权码输入框默认应是密码框'
  )
})

test('保存邮件前先就地校验端口和收件地址', () => {
  const body = notify.slice(notify.indexOf('async saveMail()'))
  assert.ok(body.includes("port < 1 || port > 65535"), '没有校验端口范围')
  assert.ok(body.includes("!emailTo.includes('@')"), '没有校验收件地址')
  assert.ok(!notify.includes('smtpPassword: this.mail.smtpPassword,'), '授权码不能进默认补丁')
})

test('电脑端注册了 reflect 域，并对未知方法报错', { skip: skipCross }, () => {
  assert.ok(protocol.includes("'reflect.state'"), 'companion 没有 reflect.state')
  assert.ok(protocol.includes("'reflect.mail.test'"), 'companion 没有测试邮件通道')
  assert.ok(protocol.includes('handleReflectRequest'), 'reflect 域没有接进 handlers 索引')
  assert.ok(
    protocol.includes('手机端不支持该操作'),
    '未知方法应统一报「手机端不支持该操作」，手机端据此判定版本过旧'
  )
})

test('进化页挂上了反思面板，设置页只留进「进化」页的入口', () => {
  assert.ok(evolution.includes('ReflectPanel'), '进化页没有注册反思组件')
  assert.ok(evolution.includes("activeTab === 'reflect'"), '进化页没有反思页签')
  assert.ok(!settings.includes('<reflect-panel'), '设置页不应再嵌反思面板')
  assert.ok(panel.includes('supported === false'), '没有区分「电脑端版本过旧」')
  assert.ok(locale.includes('"反思": "Reflection"'))
  assert.ok(locale.includes('"启用反思": "Enable reflection"'))
})

test('邮件拆成「发信邮箱」与「通知哪些事」两块，通知项由电脑端下发', () => {
  assert.ok(notify.includes("t('发信邮箱')"), '缺少发信邮箱分区')
  assert.ok(notify.includes("t('通知哪些事')"), '缺少通知哪些事分区')
  // 事件目录不写死在手机端：电脑端下发 notifyCatalog，数组顺序就是推荐优先级。
  assert.ok(notify.includes('settings?.notifyCatalog'), '面板没有读电脑端下发的通知目录')
  assert.ok(notify.includes('v-for="(entry, index) in notifyCatalog"'), '通知项没有按目录顺序渲染')
  assert.ok(notify.includes('{{ index + 1 }}.'), '通知项没有显示推荐序号')
  assert.ok(notify.includes('notifyHint(entry)'), '通知项没有显示说明文字')
  assert.ok(notify.includes('isNotifyOn(entry.id)'), '通知项没有反映当前勾选状态')
  assert.ok(notify.includes('@click="toggleNotifyEvent(entry.id)"'), '通知项不能单独开关')
  assert.ok(notify.includes('patch({ notifyEmailEvents: next })'), '勾选结果没有提交给电脑端')
  assert.ok(notify.includes('notifyEmailEnabled'), '缺少邮件通知总开关')
  assert.ok(!notify.includes('notifyCatalog: ['), '事件目录不能写死在手机端')
  assert.ok(!notify.includes('toggleMail()'), '旧的单个邮件开关应已移除')
  // 设置页把两卡合成一项「通知」，进化页不再留入口。
  assert.ok(settings.includes("id: 'settings-notify'"), '设置目录缺少通知分区')
  assert.ok(settings.includes('<notify-panel'), '设置页没有挂通知面板')
  assert.ok(!panel.includes('openNotifySettings'), '反思面板不应再引导去配置通知')
})

test('电脑端把通知目录与开关一起下发给手机端', { skip: skipCross }, () => {
  assert.ok(protocol.includes('notifyCatalog'), 'companion 没有下发 notifyCatalog')
  assert.ok(protocol.includes('notifyEmailEvents'), 'companion 没有下发 notifyEmailEvents')
  assert.ok(protocol.includes('notifyEmailEnabled'), 'companion 没有下发 notifyEmailEnabled')
  assert.ok(protocol.includes('NOTIFY_EVENTS'), '目录应复用 shared/notify-events 的定义')
})

test('分区文案都有英文翻译，旧的分区键已删', () => {
  for (const key of [
    '发信邮箱',
    '通知哪些事',
    '收件人、SMTP 登录名和发件人都是这一个地址，也就是自己发给自己。',
    '开启就通知，关闭就不通知；列表按推荐优先级排序。',
    '这台电脑的 Pilot 版本较旧，请在电脑端的「邮箱配置 → 通知配置」里设置。',
    '保存邮箱配置'
  ]) {
    assert.ok(locale.includes(`"${key}":`), `英文词典缺少「${key}」`)
  }
  assert.ok(!locale.includes('"邮件通知":'), '旧的「邮件通知」键应已移除')
  assert.ok(!locale.includes('"保存邮件设置":'), '旧的「保存邮件设置」键应已移除')
})
