import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { completeWork, collectWorks } from '../extension/src/content/workspace-collector.js'
import { workspaceRedirect } from '../extension/src/background/bridge-client.js'
import { CREATOR, WORKSPACE } from '../extension/src/shared/constants.js'

function page(t) {
  const document = new EventTarget()
  document.querySelectorAll = () => []
  document.querySelector = () => null
  Object.assign(globalThis, { document, window: {}, MouseEvent: Event })
  t.after(() => {
    delete globalThis.document
    delete globalThis.window
    delete globalThis.MouseEvent
  })
  return document
}

test('MAIN fetch/XHR 缓存跨世界读取，原响应仍可读，驳回原因命中零悬停', async t => {
  const document = page(t)
  class XHR extends EventTarget { send() { this.dispatchEvent(new Event('load')) } }
  const row = { workId: '100', auditStatus: '驳回', rejectReason: '重复内容，查看规则',
    title: '标题', views: 10, likes: 2, favorites: 3, comments: 4 }
  const window = { fetch: async () => Response.json({ data: { list: [row] } }) }
  vm.runInNewContext(await readFile(new URL('../extension/src/content/workspace-observer.js', import.meta.url), 'utf8'),
    { document, location: { pathname: WORKSPACE }, window, XMLHttpRequest: XHR, CustomEvent })
  const response = await window.fetch()
  assert.deepEqual((await response.json()).data.list[0], row)
  await new Promise(resolve => setImmediate(resolve))
  const xhr = new XHR()
  xhr.responseType = 'json'
  xhr.response = [{ ...row, workId: '101' }]
  xhr.send()
  for (const workId of ['100', '101']) {
    const item = { workId }
    await completeWork(item, { dispatchEvent: assert.fail }, assert.fail, assert.fail)
    assert.deepEqual(item, { ...row, workId, rejectReason: '重复内容' })
  }
})

test('缓存未命中时悬停一次并重试一次，仅警告一次', async t => {
  page(t)
  t.mock.method(globalThis, 'setTimeout', fn => fn())
  let attempts = 0, warnings = 0
  const trigger = { dispatchEvent(e) { if (e.type === 'mouseover') attempts++ } }
  await completeWork({ workId: '1' }, trigger, () => {}, () => warnings++)
  assert.equal(attempts, 2)
  assert.equal(warnings, 1)
})

test('增量截止保留等于 sinceTime 的作品，并停止翻页', async t => {
  const document = page(t)
  const rows = [2, 1].map(day => ({
    isConnected: true, querySelectorAll: () => [],
    querySelector(selector) {
      if (selector.startsWith('td[') && !selector.includes(' a ')) return this
      if (selector === '.gg-multi-worksInfo') return { textContent: 'ID: ' + day + ' 2026-01-0' + day + ' 10:00:00' }
      return null
    }
  }))
  document.querySelectorAll = selector => selector.startsWith('._workTable') ? rows : []
  document.querySelector = selector => selector.includes('next-next') ? {} : null
  let result
  await collectWorks(true, { sinceTime: '2026-01-02T10:00:00', check() {}, progress(items) { result = items } })
  assert.deepEqual(result.map(i => i.workId), ['2'])
})

test('仅同一发布标签、进入确认阶段后跳转才记完成', async t => {
  let state = { bridgeActiveJob: { jobId: 'job', tabId: 7, batchKey: 'b', completed: [], batches: [{ key: 'b' }] } }
  const reports = []
  globalThis.chrome = { storage: { local: {
    get: async () => ({ ...structuredClone(state), bridgeConfig: { enabled: true } }),
    set: async data => { state = data }, remove: async () => { state = {} }
  } } }
  t.after(() => { delete globalThis.chrome })
  t.mock.method(globalThis, 'setTimeout', fn => fn())
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    reports.push(JSON.parse(options.body).event)
    return Response.json({ ok: true })
  })
  await workspaceRedirect(7, CREATOR + WORKSPACE)
  state.bridgeActiveJob.verifying = true
  await workspaceRedirect(8, CREATOR + WORKSPACE)
  await workspaceRedirect(7, CREATOR + '/other')
  assert.deepEqual(reports, [])
  await workspaceRedirect(7, CREATOR + WORKSPACE + '?done=1')
  assert.deepEqual(reports, ['BATCH_DONE', 'ALL_DONE'])
})
