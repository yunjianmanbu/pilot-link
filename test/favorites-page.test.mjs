import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8')

const files = read('pages/files/index.vue')
const sessions = read('pages/sessions/index.vue')
const preview = read('pages/file/index.vue')

test('文件页有收藏分栏，并从电脑端读收藏清单', () => {
  assert.ok(files.includes("switchTab('favorites')"), '文件页缺少收藏分栏')
  assert.ok(files.includes("t('收藏')"), '收藏分栏没有中文标题')
  // 收藏存的是「工作区根 + 相对路径」，只能由电脑端读：手机端没有打开工作区的能力。
  assert.ok(files.includes("request('files.favorites'"), '收藏分栏没有向电脑端请求收藏')
})

test('收藏页可以不带会话打开（?tab=favorites）', () => {
  assert.ok(
    files.includes("options?.tab === 'favorites'"),
    '收藏页不能直达，必须先点进某个任务'
  )
  // 收藏不属于任何任务：首页顶栏要有一个不依赖会话的入口。
  assert.ok(sessions.includes("openFavorites"), '首页缺少收藏入口')
  assert.ok(
    sessions.includes("/pages/files/index?tab=favorites"),
    '首页收藏入口地址不对'
  )
})

test('点收藏条目用它自己的工作区预览，不跟随当前会话', () => {
  const start = files.indexOf('openFavorite(entry) {')
  assert.ok(start > 0, '缺少打开收藏条目的方法')
  const body = files.slice(start, start + 700)
  assert.ok(body.includes('workspace=${encodeURIComponent(entry.workspace)}'), '打开收藏时没有带上条目自己的工作区')
  assert.ok(body.includes('/pages/file/index?'), '收藏条目没有跳到预览页')
  // 预览页必须优先用传进来的工作区，否则跨工作区的收藏会打不开。
  const onLoad = preview.slice(preview.indexOf('onLoad(options) {'))
  assert.ok(
    onLoad.slice(0, 400).includes('this.workspacePath = decode(options?.workspace)'),
    '预览页没有接收工作区参数'
  )
})

test('电脑端版本过低时给出可读提示，而不是「不支持该操作」', () => {
  assert.ok(
    files.includes('电脑端版本过低，请先在电脑上更新 Pilot'),
    '旧版电脑端没有任何提示'
  )
  // 这条判断不能拿 t() 去比：英文界面下本地化的那句话永远匹配不上中文原文。
  assert.ok(
    !files.includes('message.includes(t("手机端不支持"))'),
    '用本地化文案做匹配，英文界面下永远不成立'
  )
})

test('被筛掉的收藏会解释原因，不静默少几条', () => {
  assert.ok(files.includes('favoritesHidden'), '没有记录被隐藏的收藏数量')
  assert.ok(
    files.includes('另有 {v1} 个收藏在电脑端没打开的工作区里'),
    '隐藏的收藏没有向用户解释'
  )
})
