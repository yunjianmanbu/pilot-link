/**
 * 语音录入（FunASR 2pass）在手机端的逻辑。
 *
 * 电脑端要装了 `funasr-asr` 插件、启用它、并授予 `asr:transcribe`，
 * 手机端才显示麦克风按钮——所以这里第一件事是把 `asr.status` 的返回值判成
 * 「显示 / 不显示」。判定与录音分开：判定是纯函数，能脱离设备单测；录音只是
 * 一层对 RecorderManager 的薄封装。
 *
 * 音频格式固定 16k / 单声道 / 16bit PCM：FunASR 2pass 只吃这个。手机发碎帧，
 * 攒块与断句都在电脑侧的插件里做（见 examples/plugins/funasr-asr）。
 */

export const ASR_PLUGIN_ID = 'funasr-asr'
export const ASR_PERMISSION = 'asr:transcribe'
export const ASR_STATUS_METHOD = 'asr.status'
export const ASR_CHUNK_METHOD = 'asr.chunk'
export const ASR_FINISH_METHOD = 'asr.finish'

/** 16k 单声道：改这里等于改上游，也让插件里的 600ms 攒块计算失配。 */
export const ASR_SAMPLE_RATE = 16000
/** 128ms 一帧 = 4096 字节。插件每 600ms 攒一块，一帧是它的 1/4 多一点。 */
export const ASR_FRAME_BYTES = 4096
/**
 * 收尾等断句的上限（毫秒）：电脑端还会再夹一次，这里只管别让手机等太久。
 * 不能取 1200：FunASR 的 2pass 模型要等尾包回填断句，实测同一段录音
 * 1200ms 只回「代办事」3 个字，3000ms 回满 26 个字。两边上限保持一致。
 */
export const ASR_FINISH_WAIT_MS = 3000

/** 最短暂按时间：轻点一下不值得送去识别，也避免误触凭空出现一句话。 */
export const ASR_MIN_HOLD_MS = 400
/** 按住后手指移出这个距离就算取消，和微信「松开手指取消」同一手感。 */
export const ASR_HOLD_CANCEL_DISTANCE = 48

/**
 * 松手这一刻要不要把这段录音送去识别。
 *
 * 只做两件判定：手指是否曾移开（滑动取消）、按住时间够不够。
 * 单独抽成纯函数是因为真机手势没法在单测里模拟，而这两个判定一旦错了
 * 用户就会看到「明明说了话却没反应」。
 */
export function asrHoldDecision({ heldMs, moved } = {}) {
  if (moved) return { accepted: false, reason: 'moved' }
  const held = Number(heldMs)
  if (!Number.isFinite(held) || held < ASR_MIN_HOLD_MS) return { accepted: false, reason: 'short' }
  return { accepted: true, reason: 'ok' }
}

const REASON_TEXT = {
  missing: '这台电脑没有安装语音插件，请先在电脑端插件页安装',
  disabled: '语音插件还没在电脑端启用',
  unauthorized: '语音插件没有授予「语音转写」权限',
  invalid: '语音插件的配置无效，请在电脑端检查插件页',
  'no-host': '电脑端还没准备好插件目录',
  'offline': '电脑端离线，暂时无法语音输入',
}

/**
 * `asr.status` → 按钮该不该出现。
 *
 * 严格到三个条件都要为真：只看 `available` 的话，旧电脑端或半装好的插件
 * （目录在、未启用）会让按钮出现然后每帧都报错，那比不显示更糟。
 * 认不出的返回一律按不显示处理——语音是可选能力，宁缺不误。
 */
export function asrVisibility(status) {
  const record = status && typeof status === 'object' ? status : {}
  if (record.available !== true) {
    const reason = typeof record.reason === 'string' && record.reason ? record.reason : 'missing'
    return { visible: false, reason, text: REASON_TEXT[reason] || '' }
  }
  if (record.installed === false || record.enabled === false || record.granted === false) {
    const reason = typeof record.reason === 'string' && record.reason ? record.reason : 'missing'
    return { visible: false, reason, text: REASON_TEXT[reason] || '' }
  }
  return { visible: true, reason: 'ready', text: '' }
}

/** 电脑端没接上时也不显示：按钮出现但点了没反应，比根本没有按钮更让人困惑。 */
export function asrVisibilityOffline() {
  return { visible: false, reason: 'offline', text: REASON_TEXT.offline }
}

/** 一次录音会话的 id：只用于在插件侧区分并发会话，不需要全局唯一保证。 */
export function newAsrSessionId(now = Date.now(), random = Math.random) {
  const tail = Math.floor(random() * 0x1000000)
    .toString(36)
    .padStart(4, '0')
  return `asr-${Number(now).toString(36)}-${tail}`
}

/**
 * 录音时的草稿 = 开始录音前的草稿 + 实时转写。
 *
 * 每次都从 base 重算而不是往 draft 上追加：中间结果会整句重写，追加会把
 * 同一句话越叠越多。base 是开始那一刻的快照，所以这个函数是幂等的。
 */
export function asrDraft(base, text) {
  const original = String(base == null ? '' : base)
  const spoken = String(text == null ? '' : text).trim()
  const head = original.trimEnd()
  if (!spoken) return head
  if (!head) return spoken
  return `${head} ${spoken}`
}

/** 把插件返回的快照合并进草稿；同一序号重复到达时不重绘，省一次整块文本更新。 */
export function asrSnapshot(state, payload) {
  const current = state && typeof state === 'object' ? state : {}
  const next = payload && typeof payload === 'object' ? payload : {}
  const index = Number(next.index ?? next.seq ?? 0)
  const previous = Number(current.index || 0)
  if (!Number.isFinite(index) || index < previous) {
    return { index: previous, text: String(current.text || ''), changed: false }
  }
  const text = typeof next.text === 'string' ? next.text : String(current.text || '')
  if (index === previous && text === String(current.text || '')) {
    return { index: previous, text, changed: false }
  }
  return { index, text, changed: true }
}

/** RecorderManager.start 的参数：格式不对时 FunASR 收到的是噪声。 */
export function asrRecorderOptions(options = {}) {
  const duration = Number(options.duration)
  const requested = Number.isFinite(duration) && duration > 0 ? duration : 10 * 60_000
  return {
    duration: requested,
    sampleRate: ASR_SAMPLE_RATE,
    numberOfChannels: 1,
    encodeBitRate: 48_000,
    format: 'PCM',
    // 部分平台还认这个字段：按 128ms 切帧，保证边说边有结果。
    frameSize: ASR_FRAME_BYTES,
  }
}

/**
 * 整段补发的分片大小。
 *
 * 为什么必须有这条路：`onFrameRecorded` 只对 mp3 回调，识别却只吃 16k PCM，
 * 两个条件不可能同时成立。所以「边说边出字」在手机上是奢望，真正保证有
 * 结果的是录完之后把录音文件整段发上去。
 *
 * 为什么是 32KB 而不是 64KB：电脑端 asr.chunk 对 base64 后**字符数**的上限是
 * 65536（`handlers/asr.ts` 的 MAX_CHUNK_CHARS，base64 膨胀 4/3）。64KB 字节
 * base64 后是 87384 字符，超限会被静默截断——每片丢掉四分之一音频、片与片
 * 之间留下断层，FunASR 对这样的流经常整体返回空文本，用户看到的就是「说完
 * 了什么都没发生」。32KB → 43692 字符，留足余量。
 */
export const ASR_UPLOAD_CHUNK_BYTES = 32 * 1024
/** 电脑端对单帧 base64 字符数的硬上限；分片必须换算后小于它。 */
export const ASR_MAX_CHUNK_CHARS = 64 * 1024

/**
 * 去掉 WAV/RIFF 头，只留 PCM 数据。
 * 不是 RIFF 容器（原生录音多半直接给裸 PCM）时原样返回。
 */
export function asrStripWavHeader(bytes) {
  const data = toBytes(bytes)
  if (!data || data.length <= 44) return data
  if (String.fromCharCode(data[0], data[1], data[2], data[3]) !== 'RIFF') return data
  // 逐个 chunk 找 data：fmt 块长度不固定，不能写死 44 字节偏移。
  let offset = 12
  while (offset + 8 <= data.length) {
    const id = String.fromCharCode(data[offset], data[offset + 1], data[offset + 2], data[offset + 3])
    const size =
      data[offset + 4] | (data[offset + 5] << 8) | (data[offset + 6] << 16) | (data[offset + 7] << 24)
    if (id === 'data') {
      const start = offset + 8
      const end = size > 0 ? Math.min(start + size, data.length) : data.length
      return data.subarray(start, end)
    }
    if (size < 0) break
    offset += 8 + size + (size % 2)
  }
  return data
}

/**
 * 录音文件的音频形态。
 *
 * 为什么必须先判一次：`RecorderManager` 在 Android 壳里对 `format: 'PCM'`
 * 并不总是照办，停止回调给的文件可能是 mp3 / aac 容器。把 mp3 字节当成 16k
 * 裸 PCM 送给 FunASR，上游不会报错，只会回一段空文本——用户看到的是
 * 「说完了输入框里什么都没有」，问题却不在识别服务。
 *
 * 判据只看文件头：RIFF/WAVE、ID3、MPEG 帧同步（0xFFEx）、ADTS（0xFFFx）。
 * 裸 PCM 没有任何标识，认不出时按 PCM 处理，也就是原来唯一支持的那种。
 */
export function asrAudioFormat(bytes) {
  const data = toBytes(bytes)
  if (!data || !data.length) return 'empty'
  if (
    data.length >= 12 &&
    String.fromCharCode(data[0], data[1], data[2], data[3]) === 'RIFF' &&
    String.fromCharCode(data[8], data[9], data[10], data[11]) === 'WAVE'
  ) {
    return 'wav'
  }
  if (data.length >= 3 && data[0] === 0x49 && data[1] === 0x44 && data[2] === 0x33) return 'mp3'
  if (data.length >= 2 && data[0] === 0xff) {
    // ADTS 同步字 0xFFF1 / 0xFFF9；MP3 帧头 0xFFFB / 0xFFFA / 0xFFF3。
    if ((data[1] & 0xf6) === 0xf0) return 'aac'
    if ((data[1] & 0xe0) === 0xe0) return 'mp3'
  }
  return 'pcm'
}

/** 压缩音频没法直接当 PCM 送：调用方据此给出明确原因，而不是发上去等一句空文本。 */
export function asrFormatUnsupported(format) {
  return format === 'mp3' || format === 'aac'
}

function readU16(data, offset) {
  return data[offset] | (data[offset + 1] << 8)
}

function readU32(data, offset) {
  return (data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24)) >>> 0
}

/**
 * RIFF/WAVE 头里真正决定「能不能被识别」的那几个数。
 *
 * 只看 fmt 块：编码（1=PCM，3=float）、声道、采样率、位深。不是 RIFF 容器
 * 就返回 null，调用方按裸 PCM 处理——也就是原来唯一支持的那种。
 */
export function asrWavInfo(bytes) {
  const data = toBytes(bytes)
  if (!data || data.length < 44) return null
  if (String.fromCharCode(data[0], data[1], data[2], data[3]) !== 'RIFF') return null
  if (String.fromCharCode(data[8], data[9], data[10], data[11]) !== 'WAVE') return null
  let offset = 12
  let info = null
  while (offset + 8 <= data.length) {
    const id = String.fromCharCode(data[offset], data[offset + 1], data[offset + 2], data[offset + 3])
    const size = readU32(data, offset + 4)
    if (id === 'fmt ' && offset + 24 <= data.length) {
      info = {
        formatCode: readU16(data, offset + 8),
        channels: Math.max(1, readU16(data, offset + 10)),
        sampleRate: readU32(data, offset + 12),
        bitsPerSample: readU16(data, offset + 22),
      }
    }
    if (id === 'data') {
      if (!info) return null
      const start = offset + 8
      const end = size > 0 ? Math.min(start + size, data.length) : data.length
      return { ...info, data: data.subarray(start, end) }
    }
    if (size === 0) break
    offset += 8 + size + (size % 2)
  }
  return null
}

/** 把任意位深的采样读成 Int16 序列（8bit 无符号 / 16 / 24 / 32bit 浮点或整数）。 */
function toInt16Samples(data, bitsPerSample, formatCode) {
  const bits = bitsPerSample === 8 || bitsPerSample === 24 || bitsPerSample === 32 ? bitsPerSample : 16
  const width = bits / 8
  const count = Math.floor(data.length / width)
  const out = new Int16Array(count)
  for (let i = 0; i < count; i += 1) {
    const o = i * width
    if (bits === 8) {
      out[i] = (data[o] - 128) << 8
    } else if (bits === 16) {
      out[i] = ((data[o] | (data[o + 1] << 8)) << 16) >> 16
    } else if (bits === 24) {
      // 取高 16 位：低 8 位在语音识别里没有信息量。
      out[i] = ((data[o + 1] | (data[o + 2] << 8)) << 16) >> 16
    } else if (formatCode === 3) {
      const view = new DataView(data.buffer, data.byteOffset + o, 4)
      const value = view.getFloat32(0, true)
      out[i] = Math.max(-32768, Math.min(32767, Math.round(value * 32767)))
    } else {
      out[i] = ((data[o + 2] | (data[o + 3] << 8)) << 16) >> 16
    }
  }
  return out
}

/**
 * 把一段录音规范成 FunASR 唯一接受的形态：16000Hz / 16bit / 单声道。
 *
 * 为什么必须在手机端做：平台给的容器与参数都不受控。`format: 'PCM'` 在部分
 * Android 壳上返回的是 44.1kHz 立体声 wav，裸 PCM 也可能是 8kHz，而 FunASR
 * 2pass 只按 16000Hz/16bit/单声道 解。参数错一个它不报错，只回一段空文本，
 * 用户看到的就是「说完了输入框里什么都没有」，排查方向全被带到识别服务上。
 * 所以这里把三件事都抹平：去容器、降混、线性插值重采样到 16000。
 */
export function asrNormalizePcm(bytes) {
  const data = toBytes(bytes)
  if (!data || !data.length) return null
  const info = asrWavInfo(data)
  const body = info ? info.data : data
  const channels = info ? info.channels : 1
  const sampleRate = info && info.sampleRate > 0 ? info.sampleRate : ASR_SAMPLE_RATE
  const samples = toInt16Samples(body, info ? info.bitsPerSample : 16, info ? info.formatCode : 1)
  if (!samples.length) return null
  let mono = samples
  if (channels > 1) {
    const frames = Math.floor(samples.length / channels)
    mono = new Int16Array(frames)
    for (let i = 0; i < frames; i += 1) {
      let sum = 0
      for (let c = 0; c < channels; c += 1) sum += samples[i * channels + c]
      mono[i] = Math.round(sum / channels)
    }
  }
  if (sampleRate !== ASR_SAMPLE_RATE && mono.length > 1) {
    const ratio = ASR_SAMPLE_RATE / sampleRate
    const outLength = Math.max(1, Math.floor(mono.length * ratio))
    const resampled = new Int16Array(outLength)
    for (let i = 0; i < outLength; i += 1) {
      const position = i / ratio
      const left = Math.floor(position)
      const right = Math.min(mono.length - 1, left + 1)
      const weight = position - left
      resampled[i] = Math.round(mono[left] * (1 - weight) + mono[right] * weight)
    }
    mono = resampled
  }
  const out = new Uint8Array(mono.length * 2)
  for (let i = 0; i < mono.length; i += 1) {
    out[i * 2] = mono[i] & 0xff
    out[i * 2 + 1] = (mono[i] >> 8) & 0xff
  }
  return out
}

/**
 * 这段录音的形态，写成一句话。
 *
 * 空文本时拼进提示里：是 8kHz、立体声还是 24bit，一眼就能看出问题在采集
 * 还是在电脑端的上游，不必再靠猜。裸 PCM 只能估时长（16k/16bit/mono 下
 * 32 字节正好是 1ms）。
 */
export function asrAudioFact(bytes) {
  const data = toBytes(bytes)
  if (!data || !data.length) return 'empty'
  const info = asrWavInfo(data)
  if (!info) return `pcm ${Math.max(1, Math.round(data.length / 32))}ms`
  const rate = info.sampleRate % 1000 === 0 ? `${info.sampleRate / 1000}k` : `${info.sampleRate}Hz`
  const layout = info.channels > 1 ? `${info.channels}ch` : 'mono'
  return `wav ${rate} ${layout} ${info.bitsPerSample}bit`
}

/**
 * 插件返回里的可见失败原因。
 *
 * 插件把「上游连不上 / 处理不过来」放在 message 里、把 upstream 置成 'error'。
 * 手机端以前只读 text，于是 FunASR 没起的时候用户只看到「没有录到声音」——
 * 一个与识别服务状态无关的说法，排查方向直接被带偏。
 */
export function asrFailureText(payload) {
  const record = payload && typeof payload === 'object' ? payload : {}
  const message = typeof record.message === 'string' ? record.message.trim() : ''
  if (message) return message
  if (record.upstream === 'error') return '电脑端连不上语音服务（FunASR 2pass），请先在电脑上启动它'
  return ''
}

/** 把整段 PCM 按固定大小切片；空输入返回空数组，调用方据此判断「没录到东西」。 */
export function asrChunkBytes(bytes, size = ASR_UPLOAD_CHUNK_BYTES) {
  const data = toBytes(bytes)
  if (!data || !data.length) return []
  const step = Number(size) > 0 ? Math.floor(Number(size)) : ASR_UPLOAD_CHUNK_BYTES
  const slices = []
  for (let start = 0; start < data.length; start += step) {
    slices.push(data.subarray(start, Math.min(start + step, data.length)))
  }
  return slices
}

/**
 * 录音文件在实际设备上可能出现的几种路径形态。
 *
 * RecorderManager 给的 tempFilePath 在不同平台/壳版本下有四种写法：
 * `_doc/uniapp_temp/recorder/x.wav`、`file:///storage/.../x.wav`、
 * `plus://...` 和已经转好的绝对路径。FileSystemManager 只认其中一部分，
 * 而`读不到`在调用方看来就是`没录到声音`——用户说完话什么也没发生。
 *
 * @param path 原始路径
 * @param convert 可选的本地路径转换器（App 端传 plus.io.convertLocalFileSystemURL）
 */
export function asrFileCandidates(path, convert) {
  const raw = String(path == null ? '' : path).trim()
  if (!raw) return []
  const out = []
  const push = (value) => {
    const next = String(value == null ? '' : value).trim()
    if (next && !out.includes(next)) out.push(next)
  }
  push(raw)
  if (typeof convert === 'function') {
    try {
      push(convert(raw))
    } catch {
      // 转换器本身报错就跳过，不阻断其他形态。
    }
  }
  if (raw.startsWith('file://')) {
    const bare = raw.slice('file://'.length)
    push(bare)
    try {
      push(decodeURI(bare))
    } catch {
      // 非法转义就跳过
    }
  }
  return out
}

/**
 * 读一段录音文件。拿不到文件系统或读失败时返回 null——宁可少认一段，也不要
 * 抛出让用户看到一个和录音无关的错误。
 */
export function asrReadRecording(uniApi, path, convert) {
  const candidates = asrFileCandidates(path, convert)
  if (!candidates.length || !uniApi || typeof uniApi !== 'object') return null
  let manager = null
  try {
    manager = typeof uniApi.getFileSystemManager === 'function' ? uniApi.getFileSystemManager() : null
  } catch {
    return null
  }
  if (!manager || typeof manager.readFileSync !== 'function') return null
  for (const candidate of candidates) {
    try {
      const bytes = toBytes(manager.readFileSync(candidate))
      if (bytes && bytes.length) return bytes
    } catch {
      // 换下一种路径形态接着试。
    }
  }
  return null
}

/** dataURL（plus.io.FileReader.readAsDataURL 给的结果）→ 字节；认不出就 null。 */
export function asrDataUrlBytes(dataUrl) {
  const text = typeof dataUrl === 'string' ? dataUrl : ''
  const comma = text.indexOf(',')
  if (comma <= 0) return null
  if (!/;base64$/i.test(text.slice(0, comma))) return null
  const base64 = text.slice(comma + 1).replace(/[^A-Za-z0-9+/=]/g, '')
  if (!base64) return null
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const lookup = (ch) => alphabet.indexOf(ch)
  const out = []
  let buffer = 0
  let bits = 0
  for (const ch of base64) {
    if (ch === '=') break
    const value = lookup(ch)
    if (value < 0) continue
    buffer = (buffer << 6) | value
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((buffer >> bits) & 0xff)
    }
  }
  return out.length ? Uint8Array.from(out) : null
}

/**
 * 用 plus.io 再读一次录音文件。
 *
 * 为什么还需要这一层：`uni.getFileSystemManager().readFileSync` 对
 * `_doc/...` 与 `file://` 这类路径在部分壳版本上会抛错，而同一个文件
 * 用 plus.io 的 FileReader 读得出来。读不到录音文件在调用方看来就是
 * 「说完话没反应」，所以这条兑底值得留着。拿不到 plus 或 3 秒内没读出来
 * 就返回 null，不阻断其他分支。
 */
export function asrReadRecordingViaPlus(plusApi, path, timeoutMs = 3000) {
  const candidates = asrFileCandidates(path, null)
  const io = plusApi && plusApi.io ? plusApi.io : null
  if (!io || !candidates.length || typeof io.resolveLocalFileSystemURL !== 'function') {
    return Promise.resolve(null)
  }
  const attempt = (candidate) =>
    new Promise((resolve) => {
      let settled = false
      let timer = null
      const done = (value) => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        resolve(value)
      }
      timer = setTimeout(() => done(null), timeoutMs)
      try {
        io.resolveLocalFileSystemURL(
          candidate,
          (entry) => {
            try {
              entry.file(
                (file) => {
                  try {
                    const reader = new io.FileReader()
                    reader.onloadend = (event) => {
                      const result = event && event.target ? event.target.result : null
                      done(asrDataUrlBytes(result))
                    }
                    reader.onerror = () => done(null)
                    reader.readAsDataURL(file)
                  } catch {
                    done(null)
                  }
                },
                () => done(null)
              )
            } catch {
              done(null)
            }
          },
          () => done(null)
        )
      } catch {
        done(null)
      }
    })
  return (async () => {
    for (const candidate of candidates) {
      const bytes = await attempt(candidate)
      if (bytes && bytes.length) return bytes
    }
    return null
  })()
}

function toBytes(value) {
  if (!value) return null
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  return null
}

function errorMessage(error) {
  if (!error) return '录音失败'
  if (typeof error === 'string') return error
  const message = error.errMsg || error.message
  return typeof message === 'string' && message ? message : '录音失败'
}

/**
 * 一层薄封装：拿 RecorderManager、按帧回调、把错误摊平成一句话。
 *
 * 拿不到 RecorderManager（H5 / PWA 没有这个 API）时返回 null，由页面按
 * 「这台手机不支持实时录音」处理——不要假装开始录音了却没声音。
 */
export function createVoiceRecorder(uniApi, handlers = {}) {
  const manager = uniApi && typeof uniApi.getRecorderManager === 'function' ? uniApi.getRecorderManager() : null
  if (!manager) return null
  let active = false
  let frames = 0
  let ended = false
  let tempFilePath = ''

  const emitFrame = (event) => {
    if (!active) return
    const bytes = toBytes(event && (event.frameBuffer || event.frameData))
    if (!bytes || !bytes.length) return
    frames += 1
    handlers.onFrame?.(bytes, frames)
  }
  const emitStop = (event) => {
    if (ended) return
    ended = true
    const wasActive = active
    active = false
    // 平台在停止回调里给出录音文件：拿不到帧时靠它整段补发。
    const path = event && typeof event.tempFilePath === 'string' ? event.tempFilePath : ''
    if (path) tempFilePath = path
    handlers.onStop?.({ frames, interrupted: !wasActive, tempFilePath })
  }
  const emitError = (error) => {
    const message = errorMessage(error)
    active = false
    ended = true
    handlers.onError?.(message)
  }

  if (typeof manager.onFrameRecorded === 'function') manager.onFrameRecorded(emitFrame)
  if (typeof manager.onStop === 'function') manager.onStop(emitStop)
  if (typeof manager.onError === 'function') manager.onError(emitError)

  return {
    get active() {
      return active
    },
    get frames() {
      return frames
    },
    /** 平台给出的录音文件路径；平台没给就是空串。 */
    get tempFilePath() {
      return tempFilePath
    },
    start(options = {}) {
      if (active) return
      active = true
      ended = false
      frames = 0
      tempFilePath = ''
      try {
        manager.start(asrRecorderOptions(options))
      } catch (error) {
        emitError(error)
      }
    },
    /** 主动停止：onStop 由平台回调触发，这里不重复通知。 */
    stop() {
      if (!active) return
      active = false
      try {
        manager.stop()
      } catch {
        emitStop()
      }
    },
    /** 离开页面时的兜底：无论平台有没有回调都不再往外发帧。 */
    dispose() {
      active = false
      ended = true
      try {
        manager.stop()
      } catch {
        // 已经停了就算了。
      }
    },
  }
}
