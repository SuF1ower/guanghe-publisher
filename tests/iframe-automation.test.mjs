import test from 'node:test'
import assert from 'node:assert/strict'
import { MSG, SEL } from '../extension/src/shared/constants.js'

test('已有空文本挂品时直接进入标题填写，不点击推荐商品', { timeout: 3000 }, async t => {
  const ready = Promise.withResolvers()
  const outcome = Promise.withResolvers()
  const clickable = { getClientRects: () => [{}], closest: () => null, click() {} }
  const row = {
    querySelector: selector => selector === SEL.status
      ? { textContent: '已上传' } : { ...clickable, textContent: '1.mp4' }
  }
  const runtime = {
    id: 'test',
    getURL: path => new URL('../extension/' + path, import.meta.url).href,
    onMessage: { addListener: ready.resolve },
    sendMessage(message) {
      if (message.type === MSG.ERROR) outcome.resolve(message.error)
      return { active: true }
    }
  }
  const document = {
    querySelectorAll(selector) {
      if (selector === SEL.row) return [row]
      if (selector === SEL.attached) return [{ ...clickable, textContent: '' }]
      if (selector === SEL.card || selector === SEL.trigger) throw new Error('重复挂品')
      // 在下一步终止模拟，避免继续操作发布表单。
      if (selector === SEL.title) throw new Error('已进入标题填写')
      return []
    }
  }
  const location = { pathname: '/wow/z/guang/gg_publish/gg-batch-video' }
  const globals = { window: {}, top: {}, location, chrome: { runtime }, document }
  Object.assign(globalThis, globals)
  t.after(() => { for (const key of Object.keys(globals)) delete globalThis[key] })
  t.mock.method(globalThis, 'setTimeout', callback => queueMicrotask(callback))
  await import('../extension/src/content/iframe-automation.js')
  const start = await ready.promise
  start({ id: 'job', type: MSG.START, names: ['1.mp4'], folderName: '商品' },
    { id: runtime.id }, () => {})
  assert.equal(await outcome.promise, '已进入标题填写')
})
