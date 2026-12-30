/**
 * 中继控制台展示用的手机信息：品牌机型、系统版本、App 版本。
 *
 * 跟着 `relay.hello` 的 `device` 字段发给中继器，只当展示文本用，不参与鉴权；
 * 中继器拿不到（旧版本客户端）时退回解析 WebSocket 的 User-Agent。
 * 在不支持 uni / plus 的环境（Node 测试）里返回空对象，调用方据此省略该字段。
 */
export function relayDeviceInfo() {
  let info = {}
  try {
    info = uni.getSystemInfoSync() || {}
  } catch {
    info = {}
  }
  const brand = String(info.brand || '').trim()
  const model = String(info.model || '').trim()
  const name = [brand, model].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
  const system = String(info.system || info.osVersion || '').trim()
  const platform = String(info.platform || '').trim()
  let version = ''
  try {
    version = String(plus.runtime.version || '').trim()
  } catch {
    version = ''
  }
  if (!version) {
    try {
      version = typeof uni.getAppBaseInfo === 'function' ? String(uni.getAppBaseInfo()?.appVersion || '').trim() : ''
    } catch {
      version = ''
    }
  }
  const device = {}
  if (name) device.model = name.slice(0, 60)
  if (platform) device.platform = platform.slice(0, 24)
  if (system) device.system = system.slice(0, 60)
  if (version) device.app = `Pilot Link ${version}`.slice(0, 48)
  return device
}
