// 录音规范化：把平台给的任意形态压成 FunASR 唯一接受的 16k/16bit/单声道。
//
// 为什么值得单测：真机给的是 44.1kHz 立体声 wav、8kHz 裸 PCM 还是 24bit，
// 本机都无法模拟；而参数错一个 FunASR 不报错、只回空文本。这组用例用合成
// 字节把每种形态的换算结果钉住，改逻辑时不会悄悄把整段录音变成噪声。
import test from 'node:test'
import assert from 'node:assert/strict'

import { ASR_SAMPLE_RATE, asrAudioFact, asrNormalizePcm, asrWavInfo } from '../lib/asr.js'

/** 造一段 wav：返回 { bytes, frames }，采样按正弦赋值，便于抽查是否被降混。 */
function makeWav({ sampleRate = 16000, channels = 1, bitsPerSample = 16, frames = 1600, fill = 0 } = {}) {
  const width = bitsPerSample / 8
  const dataBytes = frames * channels * width
  const bytes = new Uint8Array(44 + dataBytes)
  const write = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) bytes[offset + i] = text.charCodeAt(i)
  }
  const u32 = (offset, value) => {
    bytes[offset] = value & 0xff
    bytes[offset + 1] = (value >> 8) & 0xff
    bytes[offset + 2] = (value >> 16) & 0xff
    bytes[offset + 3] = (value >> 24) & 0xff
  }
  const u16 = (offset, value) => {
    bytes[offset] = value & 0xff
    bytes[offset + 1] = (value >> 8) & 0xff
  }
  write(0, 'RIFF')
  u32(4, 36 + dataBytes)
  write(8, 'WAVE')
  write(12, 'fmt ')
  u32(16, 16)
  u16(20, 1)
  u16(22, channels)
  u32(24, sampleRate)
  u32(28, sampleRate * channels * width)
  u16(32, channels * width)
  u16(34, bitsPerSample)
  write(36, 'data')
  u32(40, dataBytes)
  if (bitsPerSample === 16) {
    const samples = frames * channels
    for (let i = 0; i < samples; i += 1) {
      // 左右声道给不同值：降混后应落在两者之间。
      const value = channels > 1 ? (i % channels === 0 ? 1000 : 3000) : fill || 1000
      u16(44 + i * 2, value)
    }
  } else if (bitsPerSample === 8) {
    bytes.fill(128, 44)
  }
  return { bytes, frames }
}

test('asrWavInfo 读出 fmt 块的四个数', () => {
  const { bytes } = makeWav({ sampleRate: 44100, channels: 2, bitsPerSample: 16, frames: 100 })
  const info = asrWavInfo(bytes)
  assert.equal(info.sampleRate, 44100)
  assert.equal(info.channels, 2)
  assert.equal(info.bitsPerSample, 16)
  assert.equal(info.formatCode, 1)
  assert.equal(info.data.length, 100 * 2 * 2)
})

test('asrWavInfo 对裸 PCM 返回 null（不假装认出了容器）', () => {
  assert.equal(asrWavInfo(new Uint8Array(1000)), null)
  assert.equal(asrWavInfo(null), null)
})

test('16k/单声道/16bit 的 wav 原样取数据段，长度不变', () => {
  const { bytes } = makeWav({ sampleRate: 16000, channels: 1, frames: 1600 })
  const pcm = asrNormalizePcm(bytes)
  assert.equal(pcm.length, 1600 * 2)
})

test('44.1k 立体声按 16k 单声道重采样：帧数按比例缩、字节数减半', () => {
  const { bytes, frames } = makeWav({ sampleRate: 44100, channels: 2, frames: 4410 })
  const pcm = asrNormalizePcm(bytes)
  // 4410 帧 44.1k → 1600 帧 16k → 3200 字节
  assert.equal(pcm.length, Math.floor(frames * (ASR_SAMPLE_RATE / 44100)) * 2)
  // 降混后每个采样应落在 1000 与 3000 之间（左右声道的平均）
  const first = pcm[0] | (pcm[1] << 8)
  assert.equal(first, 2000)
})

test('8k 8bit 单声道会被升采样到 16k 并转成 16bit', () => {
  const { bytes, frames } = makeWav({ sampleRate: 8000, channels: 1, bitsPerSample: 8, frames: 800 })
  const pcm = asrNormalizePcm(bytes)
  assert.equal(pcm.length, frames * 2 * 2)
})

test('裸 PCM 按 16k/16bit/单声道原样返回，不猜着重采样', () => {
  const raw = new Uint8Array(3200)
  for (let i = 0; i < raw.length; i += 1) raw[i] = i % 256
  const pcm = asrNormalizePcm(raw)
  assert.equal(pcm.length, raw.length)
  assert.deepEqual(Array.from(pcm.slice(0, 8)), Array.from(raw.slice(0, 8)))
})

test('空输入返回 null，调用方据此报「这段录音是空的」', () => {
  assert.equal(asrNormalizePcm(null), null)
  assert.equal(asrNormalizePcm(new Uint8Array(0)), null)
})

test('asrAudioFact 把录音形态写成一句话，供空文本提示使用', () => {
  const stereo = makeWav({ sampleRate: 44100, channels: 2, bitsPerSample: 16, frames: 100 })
  assert.equal(asrAudioFact(stereo.bytes), 'wav 44100Hz 2ch 16bit')
  const mono = makeWav({ sampleRate: 16000, channels: 1, frames: 100 })
  assert.equal(asrAudioFact(mono.bytes), 'wav 16k mono 16bit')
  // 裸 PCM：16k/16bit/mono 下 32 字节 = 1ms
  assert.equal(asrAudioFact(new Uint8Array(32000)), 'pcm 1000ms')
  assert.equal(asrAudioFact(null), 'empty')
})
