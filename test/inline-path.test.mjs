/**
 * 回复里的本机路径与图片：手机上要能点。
 *
 * 电脑端把行内路径做成了可点按钮，但那一套在手机上不成立——助手回复走
 * rich-text，内部节点收不到点击。所以手机端换一条路：从正文里把路径和图片
 * 抽出来，单列成按钮行。这里测的就是抽取与换算这部分纯函数，外加页面接线。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  dirOfPath,
  extractImageRefs,
  extractLocalPaths,
  fileNameOf,
  isImagePath,
  looksLikeLocalPath,
  pathLabelOf,
  stripLineSuffix,
  toWorkspaceRelative,
  workspaceRelativeOf
} from '../lib/inline-path.js'

const here = dirname(fileURLToPath(import.meta.url))
const chat = readFileSync(join(here, '..', 'pages', 'chat', 'index.vue'), 'utf8')
const filesPage = readFileSync(join(here, '..', 'pages', 'files', 'index.vue'), 'utf8')

test('行号后缀先剥掉，否则 store.ts:2668 会被当成不存在的文件名', () => {
  assert.equal(stripLineSuffix('src/main/store.ts:2668'), 'src/main/store.ts')
  assert.equal(stripLineSuffix('src/main/store.ts:2668:12'), 'src/main/store.ts')
  assert.equal(stripLineSuffix('src/main/store.ts:12-34'), 'src/main/store.ts')
  assert.equal(stripLineSuffix('src/main/store.ts#L12'), 'src/main/store.ts')
  assert.equal(stripLineSuffix('src/main/store.ts#L12-L20'), 'src/main/store.ts')
  assert.equal(stripLineSuffix('`src/main/store.ts`'), 'src/main/store.ts')
  assert.equal(stripLineSuffix('"E:\\code\\a\\b.ts"'), 'E:\\code\\a\\b.ts')
})

test('认路径但不误认普通文字与网址', () => {
  assert.equal(looksLikeLocalPath('E:\\code\\agent\\x.ts'), true)
  assert.equal(looksLikeLocalPath('E:/code/agent/x.ts'), true)
  assert.equal(looksLikeLocalPath('/home/user/app/main.py'), true)
  assert.equal(looksLikeLocalPath('src/renderer/src/App.tsx'), true)
  assert.equal(looksLikeLocalPath('./scripts/deploy.mjs'), true)
  assert.equal(looksLikeLocalPath('E:\\'), false)
  assert.equal(looksLikeLocalPath('/media'), false)
  assert.equal(looksLikeLocalPath('https://example.com/a/b.ts'), false)
  assert.equal(looksLikeLocalPath('and/or'), false)
  assert.equal(looksLikeLocalPath('例如 src/main'), false)
  assert.equal(looksLikeLocalPath('半角/全角'), false)
})

test('绝对路径换算成工作区相对路径，盘符大小写不敏感', () => {
  assert.equal(workspaceRelativeOf('E:\\code\\agent\\ws', 'E:\\code\\agent\\ws\\src\\a.ts'), 'src/a.ts')
  assert.equal(workspaceRelativeOf('e:/code/agent/ws', 'E:/CODE/agent/WS/src/a.ts'), 'src/a.ts')
  assert.equal(workspaceRelativeOf('E:\\code\\agent\\ws', 'E:\\code\\other\\a.ts'), null)
  assert.equal(workspaceRelativeOf('E:\\code\\agent\\ws', 'E:\\code\\agent\\ws'), '.')
  // 前缀相同但不是子目录：不能把 ws2 当成 ws 里的文件
  assert.equal(workspaceRelativeOf('E:\\code\\ws', 'E:\\code\\ws2\\a.ts'), null)
  assert.equal(workspaceRelativeOf('', 'E:\\a\\b.ts'), null)
})

test('正文里的一段路径换算成可直接传给 files.list 的目录', () => {
  const root = 'E:\\code\\agent\\zuanshi-workspace'
  assert.equal(toWorkspaceRelative(root, 'E:\\code\\agent\\zuanshi-workspace\\src\\a.ts'), 'src/a.ts')
  assert.equal(toWorkspaceRelative(root, 'src/a.ts:41'), 'src/a.ts')
  assert.equal(toWorkspaceRelative(root, './src/a.ts'), 'src/a.ts')
  // 工作区之外的绝对路径：手机端列不出来，交给调用方提示
  assert.equal(toWorkspaceRelative(root, 'D:\\other\\a.ts'), null)
  assert.equal(toWorkspaceRelative('', 'E:\\code\\a\\b.ts'), null)
})

test('目录 / 文件名 / 按钮标签', () => {
  assert.equal(dirOfPath('src/main/store.ts'), 'src/main')
  assert.equal(dirOfPath('src/renderer/src/App.tsx'), 'src/renderer/src')
  assert.equal(dirOfPath('App.tsx'), '.')
  assert.equal(fileNameOf('E:\\code\\a\\main.py'), 'main.py')
  // 长目录名不塞进按钮，只留文件名；行号保留便于核对
  assert.equal(pathLabelOf('src/main/store.ts'), 'main/store.ts')
  assert.equal(pathLabelOf('src/main/store.ts:2668'), 'main/store.ts:2668')
  assert.equal(pathLabelOf('App.tsx'), 'App.tsx')
  assert.equal(pathLabelOf('/very/long/a-fairly-long-directory-name/x.ts'), 'x.ts')
})

test('从正文里抽本机路径：反引号与裸盘符都认，去重且排除网址', () => {
  const text = [
    '改了两个地方：',
    '- `src/renderer/src/App.tsx:621` 里的 openLocalPath',
    '- E:\\code\\agent\\ws\\pilot\\pilot\\src\\main\\store.ts 的读写白名单',
    '- 另外 `src/renderer/src/App.tsx` 重复了，只留一条',
    '- 参考 https://example.com/a/b.ts 和 `and/or` 这两个不算'
  ].join('\n')
  const paths = extractLocalPaths(text)
  assert.deepEqual(
    paths.map((entry) => entry.path),
    [
      'src/renderer/src/App.tsx',
      'E:\\code\\agent\\ws\\pilot\\pilot\\src\\main\\store.ts'
    ]
  )
  assert.equal(paths[0].label, 'src/App.tsx:621')
  assert.equal(extractLocalPaths(text, 1).length, 1)
})

test('图片引用：Markdown 图片、裸写盘符图片、远程直链', () => {
  assert.equal(isImagePath('a/b/shot.PNG'), true)
  assert.equal(isImagePath('a/b/report.pdf'), false)
  const text = [
    '效果如下：',
    '![截图](E:\\code\\agent\\ws\\.build\\shot.png)',
    '- `src/assets/logo.webp`',
    '- https://example.com/a/b.png',
    '- `src/main/store.ts` 不是图片'
  ].join('\n')
  const images = extractImageRefs(text)
  assert.deepEqual(
    images.map((entry) => ({ path: entry.path, remote: entry.remote })),
    [
      { path: 'E:\\code\\agent\\ws\\.build\\shot.png', remote: false },
      { path: 'src/assets/logo.webp', remote: false },
      { path: 'https://example.com/a/b.png', remote: true }
    ]
  )
  // 非图片路径不能混进图片列表
  assert.equal(images.some((entry) => entry.path.endsWith('.ts')), false)
})

test('聊天页把路径与图片单列按钮，点击走文件页 / previewImage', () => {
  assert.match(chat, /paths: message\.role === 'assistant' \? extractLocalPaths\(text\) : null/)
  assert.match(chat, /images: message\.role === 'assistant' \? extractImageRefs\(text\) : null/)
  assert.match(chat, /@click\.stop="openLocalPath\(entry\.path\)"/)
  assert.match(chat, /@click\.stop="previewChatImage\(entry\)"/)
  assert.match(chat, /openLocalPath\(raw\) \{[\s\S]*?toWorkspaceRelative\(workspace, raw\)/)
  assert.match(chat, /uni\.navigateTo\(\{ url: `\/pages\/files\/index\?\$\{query\}` \}\)/)
  assert.match(chat, /readRemoteBytes\(request, \{[\s\S]*?imageDataUrl\(fileNameOf\(relative\), result\.bytes\)/)
  assert.match(chat, /previewChatImage\(entry\) \{[\s\S]*?uni\.previewImage\(\{ urls: \[url\] \}\)/)
})

test('文件页认 ?dir=，直接停在路径所在目录', () => {
  assert.match(filesPage, /const dir = options\?\.dir \? String\(decodeURIComponent\(options\.dir\)\) : ''/)
  assert.match(filesPage, /this\.tab = 'workspace'\n\s+void this\.load\(\)\.then\(\(\) => this\.loadWorkspace\(dir\)\)/)
})
