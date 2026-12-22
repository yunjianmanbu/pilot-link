import assert from 'node:assert/strict'
import test from 'node:test'

import {
  asrAudioFormat,
  asrDataUrlBytes,
  asrFailureText,
  asrFormatUnsupported,
  asrReadRecordingViaPlus,
} from '../lib/asr.js'

/**
 * 「说完话输入框里什么都没有」有一类根因根本不在识别服务：录音文件本身是
 * mp3/aac 容器，被当成 16k 裸 PCM 送上去。FunASR 对这样的流不报错，只回
 * 空文本。这里把判据钉住，让那条路变成一句能看懂的错误，而不是假象。
 */

const riff = (payload) => {
  const head = new Uint8Array(12)
  head.set([0x52, 0x49, 0x46, 0x46], 0) // RIFF
  head.set([0x57, 0x41, 0x56, 0x45], 8) // WAVE
  const out = new Uint8Array(head.length + payload.length)
  out.set(head, 0)
  out.set(payload, head.length)
  return out
}

test('WAV 容器认得出，并按可送识别处理', () => {
  assert.equal(asrAudioFormat(riff(new Uint8Array(32))), 'wav')
  assert.equal(asrFormatUnsupported('wav'), false)
})

test('ID3 头与 MPEG 帧同步都算 mp3', () => {
  assert.equal(asrAudioFormat(new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00])), 'mp3')
  assert.equal(asrAudioFormat(new Uint8Array([0xff, 0xfb, 0x90, 0x00])), 'mp3')
  assert.equal(asrAudioFormat(new Uint8Array([0xff, 0xf3, 0x00, 0x00])), 'mp3')
  assert.equal(asrFormatUnsupported('mp3'), true)
})

test('ADTS 同步字算 aac，也不能直接当 PCM 送', () => {
  assert.equal(asrAudioFormat(new Uint8Array([0xff, 0xf1, 0x50, 0x80])), 'aac')
  assert.equal(asrAudioFormat(new Uint8Array([0xff, 0xf9, 0x50, 0x80])), 'aac')
  assert.equal(asrFormatUnsupported('aac'), true)
})

test('裸 PCM 没有标识，按 pcm 处理而不是误判成压缩音频', () => {
  assert.equal(asrAudioFormat(new Uint8Array([0x00, 0x01, 0x02, 0x03])), 'pcm')
  // 0x7f 开头的裸 PCM 很常见（接近满幅的采样），不能算 mp3。
  assert.equal(asrAudioFormat(new Uint8Array([0x7f, 0x01, 0x02, 0x03])), 'pcm')
  assert.equal(asrFormatUnsupported('pcm'), false)
})

test('空输入 / 非字节输入给出 empty，调用方据此报「这段录音是空的」', () => {
  assert.equal(asrAudioFormat(new Uint8Array(0)), 'empty')
  assert.equal(asrAudioFormat(null), 'empty')
  assert.equal(asrAudioFormat('not-bytes'), 'empty')
  assert.equal(asrFormatUnsupported('empty'), false)
})

test('dataURL 解回字节，非法输入给 null', () => {
  // “AQID” 是 [1, 2, 3] 的 base64。
  assert.deepEqual([...asrDataUrlBytes('data:audio/wav;base64,AQID')], [1, 2, 3])
  assert.deepEqual([...asrDataUrlBytes('data:application/octet-stream;base64,/w==')], [255])
  assert.equal(asrDataUrlBytes('data:text/plain,hello'), null)
  assert.equal(asrDataUrlBytes('AQID'), null)
  assert.equal(asrDataUrlBytes(''), null)
  assert.equal(asrDataUrlBytes(null), null)
})

test('没有 plus.io 时直接返回 null，不挂起', async () => {
  assert.equal(await asrReadRecordingViaPlus(null, '_doc/a.wav'), null)
  assert.equal(await asrReadRecordingViaPlus({ io: {} }, '_doc/a.wav'), null)
  assert.equal(await asrReadRecordingViaPlus({ io: { resolveLocalFileSystemURL() {} } }, ''), null)
})

test('plus.io 读文件：解析失败、读失败、抛错都落成 null', async () => {
  const failing = {
    io: {
      resolveLocalFileSystemURL(_path, ok, fail) {
        fail(new Error('no such file'))
      },
    },
  }
  assert.equal(await asrReadRecordingViaPlus(failing, '_doc/a.wav'), null)
  const throwing = {
    io: {
      resolveLocalFileSystemURL() {
        throw new Error('boom')
      },
    },
  }
  assert.equal(await asrReadRecordingViaPlus(throwing, '_doc/a.wav'), null)
})

test('plus.io 读文件：entry → file → FileReader 一路成功时给出字节', async () => {
  class FakeReader {
    readAsDataURL() {
      this.onloadend({ target: { result: 'data:audio/wav;base64,AQID' } })
    }
  }
  const api = {
    io: {
      FileReader: FakeReader,
      resolveLocalFileSystemURL(path, ok) {
        ok({ file: (cb) => cb({ name: path }) })
      },
    },
  }
  const bytes = await asrReadRecordingViaPlus(api, '_doc/a.wav')
  assert.deepEqual([...bytes], [1, 2, 3])
})
test('插件报的失败原因要浮出来，而不是吞成「没录到声音」', () => {
  assert.equal(
    asrFailureText({ text: '', upstream: 'error', message: '上游连不上：ECONNREFUSED' }),
    '上游连不上：ECONNREFUSED'
  )
  assert.match(asrFailureText({ text: '', upstream: 'error' }), /FunASR/)
  assert.equal(asrFailureText({ text: '你好', upstream: 'open' }), '')
  assert.equal(asrFailureText(null), '')
})
