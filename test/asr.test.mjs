import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ASR_FRAME_BYTES,
  ASR_HOLD_CANCEL_DISTANCE,
  ASR_MIN_HOLD_MS,
  ASR_SAMPLE_RATE,
  ASR_UPLOAD_CHUNK_BYTES,
  asrChunkBytes,
  asrDraft,
  asrFileCandidates,
  asrHoldDecision,
  asrReadRecording,
  asrRecorderOptions,
  asrSnapshot,
  asrStripWavHeader,
  asrVisibility,
  asrVisibilityOffline,
  createVoiceRecorder,
  newAsrSessionId,
} from '../lib/asr.js'

/**
 * 手机端语音按钮的可见性只有一个判据：电脑端装了这个插件、启用了、授权了。
 * 这里把「没装 / 装了没启用 / 没授权 / 旧版电脑端」四种情况钉住，
 * 任何一种误判成可见，用户就会看到一个点了没反应的麦克风。
 */

test('没装插件时按钮不显示，并说明原因', () => {
  const view = asrVisibility({ available: false, installed: false, enabled: false, granted: false, reason: 'missing' })
  assert.equal(view.visible, false)
  assert.equal(view.reason, 'missing')
  assert.match(view.text, /没有安装/)
})

test('目录在但没启用、没授权时也不显示', () => {
  const disabled = asrVisibility({ available: false, installed: true, enabled: false, granted: false, reason: 'disabled' })
  assert.equal(disabled.visible, false)
  const unauthorized = asrVisibility({ available: false, installed: true, enabled: true, granted: false, reason: 'unauthorized' })
  assert.equal(unauthorized.visible, false)
  assert.match(unauthorized.text, /权限/)
})

test('三个条件都满足才显示，并且 available 与布尔值冲突时按保守处理', () => {
  const ready = asrVisibility({ available: true, installed: true, enabled: true, granted: true, reason: 'ready' })
  assert.deepEqual(ready, { visible: true, reason: 'ready', text: '' })

  // 电脑端自相矛盾（说可用但 enabled=false）时不能显示。
  const inconsistent = asrVisibility({ available: true, installed: true, enabled: false, granted: true, reason: 'disabled' })
  assert.equal(inconsistent.visible, false)
})

test('认不出的返回值、空返回与离线都按不显示处理', () => {
  assert.equal(asrVisibility(undefined).visible, false)
  assert.equal(asrVisibility(null).visible, false)
  assert.equal(asrVisibility({}).visible, false)
  // 旧版电脑端没有 asr.status 时会走 request 失败，由页面用离线视图兜底。
  const offline = asrVisibilityOffline()
  assert.equal(offline.visible, false)
  assert.equal(offline.reason, 'offline')
  assert.match(offline.text, /离线/)
})

test('录音草稿从开始时的快照重算，不会把中间结果叠起来', () => {
  assert.equal(asrDraft('', '你好'), '你好')
  assert.equal(asrDraft('帮我改一下', '这个函数'), '帮我改一下 这个函数')
  // 同一句被整句重写：仍然只出现一次。
  assert.equal(asrDraft('帮我改一下', '这个函数怎么改'), '帮我改一下 这个函数怎么改')
  // 断句后文本变长，也不会重复前缀。
  assert.equal(asrDraft('帮我改一下', '这个函数怎么改。'), '帮我改一下 这个函数怎么改。')
  // 还没有结果时保持原草稿（去掉尾部空白）。
  assert.equal(asrDraft('帮我改一下 ', ''), '帮我改一下')
})

test('转写快照只在新序号或新文本时重绘', () => {
  const first = asrSnapshot({ index: 0, text: '' }, { index: 1, text: '你' })
  assert.deepEqual(first, { index: 1, text: '你', changed: true })

  const stale = asrSnapshot({ index: 3, text: '你好' }, { index: 2, text: '你' })
  assert.deepEqual(stale, { index: 3, text: '你好', changed: false })

  const same = asrSnapshot({ index: 3, text: '你好' }, { index: 3, text: '你好' })
  assert.equal(same.changed, false)

  const grown = asrSnapshot({ index: 3, text: '你好' }, { index: 3, text: '你好，世界' })
  assert.deepEqual(grown, { index: 3, text: '你好，世界', changed: true })
})

test('录音参数固定 16k 单声道 PCM，并按 128ms 切帧', () => {
  const options = asrRecorderOptions()
  assert.equal(options.sampleRate, ASR_SAMPLE_RATE)
  assert.equal(options.numberOfChannels, 1)
  assert.equal(options.format, 'PCM')
  assert.equal(options.frameSize, ASR_FRAME_BYTES)
  assert.equal(options.duration, 600_000)
})

test('会话 id 带上时间与随机尾巴，两次不会相同', () => {
  const a = newAsrSessionId(1_700_000_000_000, () => 0.5)
  const b = newAsrSessionId(1_700_000_000_001, () => 0.25)
  assert.match(a, /^asr-[0-9a-z]+-[0-9a-z]{4,}$/)
  assert.notEqual(a, b)
})

test('拿到 RecorderManager 才建录音器，帧按字节回调', () => {
  const calls = []
  const manager = {
    onFrameRecorded: (handler) => {
      calls.push('onFrameRecorded')
      manager.frame = handler
    },
    onStop: (handler) => {
      manager.stopped = handler
    },
    onError: (handler) => {
      manager.failed = handler
    },
    start: (options) => {
      manager.started = options
    },
    stop: () => {
      manager.stopCalled = true
      manager.stopped?.()
    },
  }
  const frames = []
  const recorder = createVoiceRecorder({ getRecorderManager: () => manager }, { onFrame: (bytes) => frames.push(bytes) })
  assert.ok(recorder)
  assert.deepEqual(calls, ['onFrameRecorded'])

  recorder.start()
  assert.equal(manager.started.format, 'PCM')
  assert.equal(recorder.active, true)

  manager.frame({ frameBuffer: new Uint8Array([1, 2, 3]).buffer })
  assert.equal(frames.length, 1)
  assert.deepEqual([...frames[0]], [1, 2, 3])
  assert.equal(recorder.frames, 1)

  // 停止后平台还在送帧：不能再往外发。
  recorder.stop()
  manager.frame({ frameBuffer: new Uint8Array([4]).buffer })
  assert.equal(frames.length, 1)
})

test('没有 RecorderManager 时不假装能录音，错误也摊平成一句话', () => {
  assert.equal(createVoiceRecorder({}), null)

  const manager = {
    onFrameRecorded: () => {},
    onStop: () => {},
    onError: (handler) => {
      manager.failed = handler
    },
    start: () => {
      throw new Error('not supported')
    },
    stop: () => {},
  }
  const errors = []
  const recorder = createVoiceRecorder({ getRecorderManager: () => manager }, { onError: (message) => errors.push(message) })
  recorder.start()
  assert.equal(recorder.active, false)
  assert.deepEqual(errors, ['not supported'])
})

/** 下面四个用例盯的是「录完点结束没文本」那个 bug 的成因：
 *  uni 的帧回调只对 mp3 触发，所以真正把音频送到电脑端的是录音文件。
 *  这一段纯逻辑在 lib/asr.js，不需要设备就能钉住。 */

function wavOf(payload) {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + payload.length, 4)
  header.write('WAVE', 8, 'ascii')
  header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(ASR_SAMPLE_RATE, 24)
  header.writeUInt32LE(ASR_SAMPLE_RATE * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(payload.length, 40)
  return Buffer.concat([header, payload])
}

test('WAV 包装的录音去掉头后刚好是 PCM', () => {
  const pcm = Buffer.alloc(3200, 1)
  const stripped = asrStripWavHeader(wavOf(pcm))
  assert.equal(stripped.length, pcm.length)
  assert.equal(stripped[0], 1)
})

test('裸 PCM 不会被误切，太短的数据原样返回', () => {
  const raw = Buffer.alloc(800, 7)
  assert.equal(asrStripWavHeader(raw).length, 800)
  assert.equal(asrStripWavHeader(Buffer.alloc(20, 7)).length, 20)
})

test('整段录音按 64KB 切片，最后一片可以不满', () => {
  const total = ASR_UPLOAD_CHUNK_BYTES * 2 + 100
  const slices = asrChunkBytes(Buffer.alloc(total, 3))
  assert.equal(slices.length, 3)
  assert.equal(slices[0].length, ASR_UPLOAD_CHUNK_BYTES)
  assert.equal(slices[2].length, 100)
  assert.deepEqual(asrChunkBytes(new Uint8Array(0)), [])
})

test('读不到录音文件时返回 null，不抛错', () => {
  assert.equal(asrReadRecording(null, 'x'), null)
  assert.equal(asrReadRecording({}, 'x'), null)
  const failing = { getFileSystemManager: () => ({ readFileSync: () => { throw new Error('denied') } }) }
  assert.equal(asrReadRecording(failing, 'x'), null)
})

test('停止回调把录音文件路径带出来', () => {  const handlers = []
  const manager = {
    onFrameRecorded: () => {},
    onStop: (fn) => handlers.push(fn),
    onError: () => {},
    start: () => {},
    stop: () => handlers.forEach((fn) => fn({ tempFilePath: '/tmp/a.wav' })),
  }
  const recorder = createVoiceRecorder({ getRecorderManager: () => manager }, {})
  recorder.start()
  recorder.stop()
  assert.equal(recorder.frames, 0)
  assert.equal(recorder.tempFilePath, '/tmp/a.wav')
})

/**
 * 按住说话的判定：轻点一下不该送去识别（会凭空出一句噪声），
 * 手指滑走则当作取消（和微信「松开手指取消」同一手感）。
 */
test('按住够久且没滑走才识别', () => {
  assert.deepEqual(asrHoldDecision({ heldMs: ASR_MIN_HOLD_MS, moved: false }), {
    accepted: true,
    reason: 'ok'
  })
  assert.equal(asrHoldDecision({ heldMs: 3000, moved: false }).accepted, true)
})

test('轻点点就松手不识别', () => {
  const short = asrHoldDecision({ heldMs: ASR_MIN_HOLD_MS - 1, moved: false })
  assert.equal(short.accepted, false)
  assert.equal(short.reason, 'short')
  assert.equal(asrHoldDecision({}).reason, 'short')
})

test('手指滑走即使按得再久也取消', () => {
  const moved = asrHoldDecision({ heldMs: 5000, moved: true })
  assert.equal(moved.accepted, false)
  assert.equal(moved.reason, 'moved')
  assert.ok(ASR_HOLD_CANCEL_DISTANCE > 0)
})

/**
 * 录音文件的四种路径形态：设备上给哪种都不一定，读不到就会变成用户眼里的
 * 「说完了什么都没发生」，所以每一种都得试到。
 */
test('file:// 路径会同时试带协议与去协议两种', () => {
  assert.deepEqual(asrFileCandidates('file:///storage/a.wav'), [
    'file:///storage/a.wav',
    '/storage/a.wav'
  ])
})

test('_doc 相对路径保留原样，并接上转换器的绝对路径', () => {
  assert.deepEqual(asrFileCandidates('_doc/uniapp_temp/r.wav', (p) => `/abs/${p}`), [
    '_doc/uniapp_temp/r.wav',
    '/abs/_doc/uniapp_temp/r.wav'
  ])
})

test('转换器报错不影响原始路径', () => {
  assert.deepEqual(
    asrFileCandidates('_doc/a.wav', () => {
      throw new Error('boom')
    }),
    ['_doc/a.wav']
  )
})

test('空路径没有任何候选', () => {
  assert.deepEqual(asrFileCandidates(''), [])
  assert.deepEqual(asrFileCandidates(null), [])
  assert.equal(asrReadRecording(null, '/x.wav'), null)
})

test('第一种路径读失败时改用下一种', () => {
  const tried = []
  const uniApi = {
    getFileSystemManager: () => ({
      readFileSync: (p) => {
        tried.push(p)
        if (p.startsWith('file://')) throw new Error('bad path')
        return new Uint8Array([1, 2, 3])
      }
    })
  }
  const bytes = asrReadRecording(uniApi, 'file:///s/a.wav')
  assert.deepEqual([...bytes], [1, 2, 3])
  assert.deepEqual(tried, ['file:///s/a.wav', '/s/a.wav'])
})
