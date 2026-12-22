import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  EVOLUTION_METHOD_PREFIXES,
  isEvolutionMethod,
} from '../lib/evolution-methods.js'

/**
 * 产品版电脑不挂载自进化处理器（主进程只在开发版 `createEvolutionControls`）。
 * 手机端面板已经在入口按 `capabilities.evolution` 隐藏，但动作函数本身没有守卫，
 * 这里钉住「统一出口拦截」这条接线：只要方法名落在进化组里，产品版就不再发出去。
 *
 * 前半段真跑纯函数，后半段断言 store 的接线（uni-app 的 store 无法直接实例化）。
 */
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const store = fs.readFileSync(path.join(ROOT, 'store/index.js'), 'utf8')

test('识别电脑端自进化的七组处理器', () => {
  assert.deepEqual(EVOLUTION_METHOD_PREFIXES, [
    'evolution.',
    'evolve.',
    'reflect.',
    'selfHeal.',
    'selfCheck.',
    'moduleCheck.',
    'learning.',
  ])
})

test('store 里出现的每个进化类方法名都被识别，没有漏网', () => {
  const called = [...store.matchAll(/request\(\s*'([a-zA-Z]+(?:\.[a-zA-Z]+)+)'/g)].map(
    (match) => match[1],
  )
  const evolutionCalls = called.filter((method) =>
    /^(evolution|evolve|reflect|selfHeal|selfCheck|moduleCheck|learning)\./.test(method),
  )
  // 进化页七个页签的动作与读取都在这里：少于 20 个说明上面的正则已经跟不上调用写法。
  assert.ok(
    evolutionCalls.length >= 20,
    `只扫到 ${evolutionCalls.length} 个进化类请求，正则或调用写法变了`,
  )
  for (const method of evolutionCalls) {
    assert.equal(isEvolutionMethod(method), true, `${method} 没被识别成进化类`)
  }
})

test('其它方法不会被误判成进化类', () => {
  for (const method of [
    'device.info',
    'sessions.list',
    'sessions.delete',
    'update.install',
    'schedules.listAll',
    'settings.update',
    'approvals.list',
    'notify.catalog',
    'memories.list',
  ]) {
    assert.equal(isEvolutionMethod(method), false, `${method} 被误判`)
  }
})

test('非字符串不抛错：老调用点传 undefined 时按「不是进化类」处理', () => {
  for (const value of [undefined, null, 42, {}, ['evolution.state']]) {
    assert.equal(isEvolutionMethod(value), false)
  }
})

test('request() 在产品版对进化类请求早退，且不影响其它方法', () => {
  assert.match(
    store,
    /import \{ isEvolutionMethod \} from '\.\.\/lib\/evolution-methods\.js'/,
    'store 没有引入判断函数',
  )
  assert.match(
    store,
    /export function request\(method, params, timeout\) \{\s*if \(!client\) return Promise\.reject\(new Error\(t\("尚未连接电脑"\)\)\)[\s\S]{0,600}?if \(isEvolutionMethod\(method\) && !evolutionHostAvailable\(\)\) \{\s*return Promise\.reject\(new Error\(t\("这台电脑是产品版，没有自进化功能"\)\)\)\s*\}\s*return client\.request\(method, params, timeout\)/,
    'request() 没有在出口拦截进化类方法',
  )
})

test('早退文案在英文表里有对应译文，不会漏成中文', () => {
  const localeEn = fs.readFileSync(path.join(ROOT, 'lib/locale-en.js'), 'utf8')
  assert.ok(
    localeEn.includes('"这台电脑是产品版，没有自进化功能"'),
    '英文文案表缺少这条键',
  )
})
