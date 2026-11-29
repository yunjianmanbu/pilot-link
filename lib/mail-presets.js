import { getLocale } from './i18n.js'

/**
 * 服务器预设按当前语言取名：品牌名不翻成中文以外的东西，只有中文名需要翻译。
 */
const localized = (zh, en) => (getLocale() === 'en' ? en : zh)

/**
 * 常用邮箱服务商，与电脑端 `src/shared/mail-presets.ts` 的 MAIL_PRESETS 同序同 host。
 * 域名只用来按地址自动识别服务商；地址本身始终由用户自己填。
 *
 * 设置页的「通知」与进化页的反思面板以前各存一份，通知搬进设置后两边共用这一份，
 * 改服务商列表只改这里（电脑端那份要同时改，有测试守着）。
 */
export const MAIL_PRESETS = [
  {
    id: '163',
    label: () => localized('网易 163 邮箱', 'NetEase 163 Mail'),
    domains: ['163.com'],
    host: 'smtp.163.com',
    port: 465,
    security: 'tls'
  },
  {
    id: '126',
    label: () => localized('网易 126 邮箱', 'NetEase 126 Mail'),
    domains: ['126.com'],
    host: 'smtp.126.com',
    port: 465,
    security: 'tls'
  },
  {
    id: 'yeah',
    label: () => localized('网易 yeah.net', 'NetEase yeah.net'),
    domains: ['yeah.net'],
    host: 'smtp.yeah.net',
    port: 465,
    security: 'tls'
  },
  {
    id: 'qq',
    label: () => localized('QQ 邮箱 / Foxmail', 'QQ Mail / Foxmail'),
    domains: ['qq.com', 'foxmail.com'],
    host: 'smtp.qq.com',
    port: 465,
    security: 'tls'
  },
  {
    id: 'exmail',
    label: () => localized('腾讯企业邮', 'Tencent Exmail'),
    domains: [],
    host: 'smtp.exmail.qq.com',
    port: 465,
    security: 'tls'
  },
  {
    id: 'sina',
    label: () => localized('新浪邮箱', 'Sina Mail'),
    domains: ['sina.com', 'sina.cn'],
    host: 'smtp.sina.com',
    port: 465,
    security: 'tls'
  },
  {
    id: '139',
    label: () => localized('中国移动 139 邮箱', 'China Mobile 139 Mail'),
    domains: ['139.com'],
    host: 'smtp.139.com',
    port: 465,
    security: 'tls'
  },
  {
    id: '189',
    label: () => localized('中国电信 189 邮箱', 'China Telecom 189 Mail'),
    domains: ['189.cn'],
    host: 'smtp.189.cn',
    port: 465,
    security: 'tls'
  },
  {
    id: 'gmail',
    label: () => 'Gmail',
    domains: ['gmail.com', 'googlemail.com'],
    host: 'smtp.gmail.com',
    port: 465,
    security: 'tls'
  },
  {
    id: 'outlook',
    label: () => 'Outlook / Hotmail',
    domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com'],
    host: 'smtp-mail.outlook.com',
    port: 587,
    security: 'starttls'
  },
  {
    id: 'icloud',
    label: () => localized('iCloud 邮箱', 'iCloud Mail'),
    domains: ['icloud.com', 'me.com', 'mac.com'],
    host: 'smtp.mail.me.com',
    port: 587,
    security: 'starttls'
  },
  {
    id: 'yahoo',
    label: () => localized('Yahoo 邮箱', 'Yahoo Mail'),
    domains: ['yahoo.com', 'ymail.com'],
    host: 'smtp.mail.yahoo.com',
    port: 465,
    security: 'tls'
  },
  {
    id: 'zoho',
    label: () => localized('Zoho 邮箱', 'Zoho Mail'),
    domains: ['zoho.com', 'zohomail.com'],
    host: 'smtp.zoho.com',
    port: 465,
    security: 'tls'
  },
  {
    id: 'yandex',
    label: () => localized('Yandex 邮箱', 'Yandex Mail'),
    domains: ['yandex.com', 'yandex.ru'],
    host: 'smtp.yandex.com',
    port: 465,
    security: 'tls'
  },
  {
    id: 'gmx',
    label: () => localized('GMX 邮箱', 'GMX Mail'),
    domains: ['gmx.com', 'gmx.net'],
    host: 'smtp.gmx.com',
    port: 465,
    security: 'tls'
  }
]

/** 第一个地址的域名（小写、去首尾点）：多收件人时只看它以识别服务商。 */
export const mailDomainOf = (address) => {
  const first = String(address || '').split(/[,;]/)[0].trim()
  const at = first.lastIndexOf('@')
  return at < 0 ? '' : first.slice(at + 1).trim().toLowerCase().replace(/^\.+|\.+$/g, '')
}

export const matchPresetByEmail = (address) => {
  const domain = mailDomainOf(address)
  if (!domain) return null
  return (
    MAIL_PRESETS.find((preset) =>
      preset.domains.some((entry) => domain === entry || domain.endsWith(`.${entry}`))
    ) || null
  )
}

export const matchPresetByHost = (host) => {
  const normalized = String(host || '').trim().toLowerCase()
  if (!normalized) return null
  return MAIL_PRESETS.find((preset) => preset.host === normalized) || null
}

export const EMPTY_MAIL = {
  emailTo: '',
  smtpHost: '',
  smtpPort: '465',
  smtpSecurity: 'tls',
  smtpPassword: ''
}
