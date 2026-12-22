/**
 * 上行分片必须落在电脑端 asr.chunk 的字符上限以内。
 *
 * 为什么单独一个测试文件：这个上限跨了两个仓库（手机端 lib/asr.js 与桌面端
 * handlers/asr.ts），没有任何编译器或类型能把它俩对上。1.4.4 之前分片写成
 * 64KB 字节，base64 后 87384 字符 > 65536，被 requireString 静默截断——每片
 * 丢掉四分之一音频、片与片之间留下断层，FunASR 对断开的 PCM 经常整段回空，
 * 用户看到的就是「说完了输入框里什么都没有」。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ASR_MAX_CHUNK_CHARS,
  ASR_UPLOAD_CHUNK_BYTES,
  asrChunkBytes,
  asrStripWavHeader,
} from '../lib/asr.js'

/** base64 按 3 字节一组膨胀成 4 字符：这是上行真正要过的闸门。 */
function base64Chars(bytes) {
  return Math.ceil(bytes / 3) * 4
}

test('单个分片 base64 后不超过电脑端上限', () => {
  const chars = base64Chars(ASR_UPLOAD_CHUNK_BYTES)
  assert.ok(
    chars <= ASR_MAX_CHUNK_CHARS,
    `分片 ${ASR_UPLOAD_CHUNK_BYTES} 字节 → ${chars} 字符，超过上限 ${ASR_MAX_CHUNK_CHARS}`
  )
})

test('上限常量与桌面端 MAX_CHUNK_CHARS 一致', () => {
  // handlers/asr.ts 的 MAX_CHUNK_CHARS = 64 * 1024，改一边必须改另一边。
  assert.equal(ASR_MAX_CHUNK_CHARS, 64 * 1024)
})

test('六秒多音频切片后每一片都在上限内且拼回原字节', () => {
  // 213440 字节 ≈ 6.67 秒 16k 单声道 PCM，与 tmp/speech.wav 的实测量一致。
  const pcm = new Uint8Array(213440)
  for (let index = 0; index < pcm.length; index += 1) pcm[index] = index % 251
  const slices = asrChunkBytes(pcm)
  assert.ok(slices.length > 1, '要能真正切开，否则测不到上限')
  for (const slice of slices) {
    assert.ok(base64Chars(slice.length) <= ASR_MAX_CHUNK_CHARS)
  }
  const total = slices.reduce((sum, slice) => sum + slice.length, 0)
  assert.equal(total, pcm.length)
})

test('带 RIFF 头的录音去掉头后才切片', () => {
  const body = new Uint8Array(1024).fill(7)
  // 标准 44 字节头：RIFF(0) / fileSize(4) / WAVE(8) / fmt(12,16 字节内容) /
  // data(36) / bodySize(40)，PCM 数据从 44 开始。fmt 声明 16 字节就必须
  // 真的留出 16 字节，否则 data 块会被定到错位置。
  const header = new Uint8Array(44)
  const view = new DataView(header.buffer)
  header.set([0x52, 0x49, 0x46, 0x46], 0) // RIFF
  header.set([0x57, 0x41, 0x56, 0x45], 8) // WAVE
  view.setUint32(4, 36 + body.length, true)
  header.set([0x66, 0x6d, 0x74, 0x20], 12) // "fmt "
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // 单声道
  view.setUint32(24, 16000, true)
  view.setUint32(28, 32000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  header.set([0x64, 0x61, 0x74, 0x61], 36) // "data"
  view.setUint32(40, body.length, true)
  const file = new Uint8Array(header.length + body.length)
  file.set(header, 0)
  file.set(body, header.length)
  const stripped = asrStripWavHeader(file)
  assert.equal(stripped.length, body.length)
  assert.deepEqual([...stripped], [...body])
})
