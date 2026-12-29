import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createBridgeServer } from '../bridge/server.mjs'

test('本地指令桥支持按日期扫描商品目录、下发任务、流式读文件与回传作品结果', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gh-bridge-'))
  const bridge = createBridgeServer({ rootDir: root, port: 0 })
  try {
    await mkdir(path.join(root, '20261228_素材', '商品甲'), { recursive: true })
    await mkdir(path.join(root, '20261228_素材', '商品乙'), { recursive: true })
    await writeFile(path.join(root, '20261228_素材', '商品甲', 'a1.mp4'), 'FAKE_MP4_A')
    await writeFile(path.join(root, '20261228_素材', '商品乙', 'b1.mp4'), 'FAKE_MP4_B')

    const addr = await bridge.start()
    const base = `http://${addr.address}:${addr.port}`

    const enq = await (await fetch(base + '/commands', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'START_BATCH', date: '2026-12-28', productMode: 'recommend_first' })
    })).json()
    assert.equal(enq.ok, true)
    assert.equal(enq.matchedDateDir, '20261228_素材')
    assert.equal(enq.batches.length, 2)

    const polled = await (await fetch(base + '/bridge/poll')).json()
    assert.equal(polled.command.type, 'START_BATCH')
    assert.equal(polled.command.config.productMode, 'recommend_first')

    const q = new URLSearchParams({
      jobId: polled.command.jobId, batchKey: polled.command.batches[0].key, index: '0'
    })
    const fileRes = await fetch(base + '/bridge/file?' + q)
    assert.equal(fileRes.status, 200)
    assert.equal(await fileRes.text(), 'FAKE_MP4_A')

    await fetch(base + '/bridge/report', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: 'WORKS_COLLECTED', state: 'DONE',
        payload: { meta: { count: 1 }, items: [{ workId: '4483031906383984', title: '测试' }] }
      })
    })
    const latest = await (await fetch(base + '/works/latest')).json()
    assert.equal(latest.items.length, 1)
    assert.equal(latest.items[0].workId, '4483031906383984')

    const health = await (await fetch(base + '/health')).json()
    assert.equal(health.connected, true)
  } finally {
    await bridge.stop()
    await rm(root, { recursive: true, force: true })
  }
})
