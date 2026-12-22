import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { readClientTree } from './client-source.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8')

const {
  hostOnline,
  normalizeRemoteHost,
  normalizeRemoteHostList,
  normalizeReversePeer,
  normalizeRunningSessions,
  normalizeReversePeerList
} = await import('../lib/remote-pilots.js')

const page = read('pages/remote-pilots/index.vue')
const pages = read('pages.json')
const settings = read('pages/settings/index.vue')
const store = read('store/index.js')
const locale = read('lib/locale-en.js')
const companion = readClientTree('src/main/companion')

test('远程主机视图收敛：缺字段给默认值，缺 id 的丢掉', () => {
  assert.equal(normalizeRemoteHost(null), null)
  assert.equal(normalizeRemoteHost({ id: '   ' }), null)
  assert.equal(normalizeRemoteHost('nope'), null)

  const full = normalizeRemoteHost({
    id: 'h1',
    deviceId: 'dev-1',
    deviceName: '办公室电脑',
    relayHost: 'relay.medpilot.cc',
    addedAt: '2026-12-01T00:00:00.000Z',
    state: 'online',
    kind: 'cli',
    reverse: true,
    error: '',
    connectedAt: '2026-12-01T01:00:00.000Z'
  })
  assert.equal(full.deviceName, '办公室电脑')
  assert.equal(full.state, 'online')
  assert.equal(full.kind, 'cli')
  assert.equal(full.reverse, true)
  assert.equal(hostOnline(full), true)

  // 设备名缺失时回退到设备标识，再回退到记录 id；未知状态视为未连接。
  const sparse = normalizeRemoteHost({ id: 'h2', deviceId: 'dev-2', state: 'weird' })
  assert.equal(sparse.deviceName, 'dev-2')
  assert.equal(sparse.state, 'idle')
  assert.equal(sparse.kind, 'desktop')
  assert.equal(sparse.reverse, false)
  assert.equal(hostOnline(sparse), false)
  assert.equal(normalizeRemoteHost({ id: 'h3' }).deviceName, 'h3')
  // 非布尔 reverse 不放行（后端只认严格 true）。
  assert.equal(normalizeRemoteHost({ id: 'h4', reverse: 'yes' }).reverse, false)
})

test('主机列表去重且容忍 { hosts } 包裹', () => {
  const list = normalizeRemoteHostList([
    { id: 'a', deviceName: 'A' },
    { id: 'a', deviceName: 'A2' },
    { id: '' },
    null,
    { id: 'b', deviceName: 'B' }
  ])
  assert.deepEqual(list.map((host) => host.id), ['a', 'b'])
  assert.equal(list[0].deviceName, 'A')
  assert.deepEqual(
    normalizeRemoteHostList({ hosts: [{ id: 'c' }] }).map((host) => host.id),
    ['c']
  )
  assert.deepEqual(normalizeRemoteHostList(undefined), [])
  assert.deepEqual(normalizeRemoteHostList({ nope: 1 }), [])
})

test('远程主机上正在跑的会话：缺 id 丢弃，最多 5 条', () => {
  const host = normalizeRemoteHost({
    id: 'h1',
    runningSessions: [
      { id: 's1', title: '重构', workspaceName: '工作区' },
      { id: '', title: '脏数据' },
      null,
      ...Array.from({ length: 6 }, (_, i) => ({ id: `x${i}` }))
    ]
  })
  assert.equal(host.runningSessions.length, 5)
  assert.deepEqual(host.runningSessions[0], {
    id: 's1',
    title: '重构',
    workspaceName: '工作区'
  })
  assert.deepEqual(normalizeRemoteHost({ id: 'h2' }).runningSessions, [])
  assert.deepEqual(normalizeRunningSessions('nope'), [])
})

test('反控对端视图：名称回退与在线标记', () => {
  assert.equal(normalizeReversePeer({ name: 'x' }), null)
  const peer = normalizeReversePeer({
    phoneId: 'p1',
    name: '小李的电脑',
    online: true,
    pairedAt: 1700000000000
  })
  assert.equal(peer.name, '小李的电脑')
  assert.equal(peer.online, true)
  assert.equal(peer.pairedAt, '1700000000000')
  assert.equal(normalizeReversePeer({ phoneId: 'p2' }).name, 'p2')
  assert.equal(normalizeReversePeer({ phoneId: 'p3', online: 1 }).online, false)

  const list = normalizeReversePeerList({ peers: [{ phoneId: 'p1' }, { phoneId: '' }] })
  assert.deepEqual(list.map((item) => item.phoneId), ['p1'])
  assert.deepEqual(normalizeReversePeerList(null), [])
})

test('接入表单在页面按页签判非空，与电脑端口径一致', () => {
  assert.ok(page.includes("this.pairError = t('请先粘贴接入码')"), '粘贴接入码为空时应在本地拦下')
  assert.ok(page.includes("this.pairError = t('请填写唯一码')"), '唯一码为空时应在本地拦下')
  assert.ok(page.includes("this.pairError = t('请填写密码')"), '密码为空时应在本地拦下')
})

test('远程 Pilot 管理页已注册，设置页有入口', () => {
  assert.ok(pages.includes('"pages/remote-pilots/index"'), 'pages.json 缺少远程 Pilot 管理页')
  assert.ok(settings.includes('@click="openRemotePilots"'), '设置页缺少远程 Pilot 管理入口')
  assert.ok(
    settings.includes("uni.navigateTo({ url: '/pages/remote-pilots/index' })"),
    '设置页入口没有跳到远程 Pilot 管理页'
  )
})

test('页面把两套接入方式与每台主机的动作都接到 store', () => {
  for (const action of [
    'loadRemotePilots',
    'pairRemotePilot',
    'pairRemotePilotByCode',
    'connectRemotePilot',
    'disconnectRemotePilot',
    'removeRemotePilot',
    'renameRemotePilot',
    'setRemotePilotReverse',
    'openRemotePilotSshTerminal',
    'fetchRemotePilotSshFix',
    'openRemotePilotSshSettings',
    'stopRemotePilotSession'
  ]) {
    assert.ok(page.includes(action), `页面没有调用 ${action}`)
  }
  assert.ok(page.includes('host.runningSessions'), '页面没有渲染线上正在跑的会话')
  assert.ok(page.includes("t('粘贴接入码')") && page.includes("t('唯一码')"), '页面缺少接入方式页签')
  assert.ok(page.includes('store.remoteSupported === false'), '没有处理旧版电脑端')
  assert.ok(page.includes('v-for="host in hosts"'), '页面没有渲染远程主机列表')
  assert.ok(page.includes('v-for="peer in peers"'), '页面没有渲染反控对端列表')
})

test('store 用与电脑端 IPC 同名的 remote.* 协议发动作，并响应 remote.changed', () => {
  for (const method of [
    'remote.hosts',
    'remote.reversePeers',
    'remote.pair',
    'remote.pairCode',
    'remote.connect',
    'remote.disconnect',
    'remote.remove',
    'remote.rename',
    'remote.setReverse',
    'remote.openSshTerminal',
    'remote.sshFix',
    'remote.openSshSettings',
    'remote.stopSession'
  ]) {
    assert.ok(store.includes(`'${method}'`), `store 没有调用 ${method}`)
  }
  assert.ok(store.includes("case 'remote.changed':"), 'store 没有监听 remote.changed')
  assert.ok(store.includes('remoteSupported = false'), '旧版电脑端没有降级为「不支持」')
  assert.ok(
    store.includes("不支持在手机上管理远程"),
    '电脑端未注入 remote 服务时的提示没有被识别为「不支持」'
  )
})

test('电脑端 companion 已暴露同名的 remote.* 动作', { skip: companion == null ? '独立仓库不含桌面端源码' : false }, () => {
  // 反控对端列表在电脑端走前置分支（不依赖 RemoteService），所以只查字符串。
  assert.ok(companion.includes("'remote.reversePeers'"), '电脑端 companion 缺少 remote.reversePeers')
  for (const method of [
    'remote.hosts',
    'remote.pair',
    'remote.pairCode',
    'remote.connect',
    'remote.disconnect',
    'remote.remove',
    'remote.rename',
    'remote.setReverse',
    'remote.openSshTerminal',
    'remote.sshFix',
    'remote.openSshSettings',
    'remote.stopSession'
  ]) {
    assert.ok(companion.includes(`case '${method}'`), `电脑端 companion 缺少 ${method}`)
  }
  assert.ok(companion.includes('canManageHost(access)'), '电脑端没有拦客户机用户')
  assert.ok(companion.includes('server.options.remote'), '电脑端没有注入 RemoteService')
})

test('远程 Pilot 管理的英文文案齐全', () => {
  for (const text of [
    '远程 Pilot 管理',
    '这台电脑的 Pilot 版本较旧，不支持远程 Pilot 管理。请先在电脑上升级 Pilot。',
    '接入一台远程电脑',
    '粘贴接入码',
    '唯一码',
    '密码',
    '显示名称（可留空）',
    '接入中…',
    '接入',
    '已接入的远程电脑',
    '还没有接入远程电脑。',
    '断开',
    '关闭反控',
    '开启反控',
    '打开 SSH 终端',
    '改名',
    '让对方打开设置页',
    '已允许反控本机的 Pilot',
    '还没有控制端获得反控授权。',
    '在线',
    '离线',
    '连接中…',
    '连接出错',
    '未连接',
    '命令行节点',
    '桌面端',
    '已开启反控：{v1} 可以控制本机',
    '已关闭反控：{v1} 不能再控制本机',
    '直连 SSH 不通，已通过中继打开远程终端：{v1}',
    '已在新终端里打开 SSH：{v1}',
    '已让对方电脑打开系统设置页，打开 SSH 服务后重试。',
    '对方无法自动打开设置页：{v1}',
    '请先粘贴对方电脑生成的接入码',
    '请填写唯一码和密码',
    '请填写唯一码',
    '请填写密码',
    '请先粘贴接入码',
    '线上正在跑',
    '已停止远程会话',
    '缺少要停止的会话',
    '缺少远程主机',
    '这台电脑的 Pilot 版本较旧，不支持在手机上停止远程会话'
  ]) {
    assert.ok(locale.includes(`"${text}"`), `英文词典缺少：${text}`)
  }
})
