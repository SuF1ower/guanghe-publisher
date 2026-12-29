import { createServer } from 'node:http'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createBridgeServer } from '../bridge/server.mjs'
import { createScheduler } from '../bridge/sync-scheduler.mjs'

test('发布 → 排程 → 失败保留 → 手工重放 → 重启恢复账本并自动补偿', async t => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'gh-ledger-'))
  const dataDir = path.join(rootDir, 'data')
  const files = dir => readdir(path.join(dataDir, dir))
  const read = name => readFile(path.join(dataDir, name), 'utf8')
  let online = false, bridge, base
  const requests = []
  const receiver = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({ headers: req.headers, body })
    if (!online) return req.socket.destroy()
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true }))
  })
  await new Promise(resolve => receiver.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => receiver.close(resolve)))
  async function launch() {
    bridge = createBridgeServer({ rootDir, dataDir, port: 0, firstDelayMs: 5, retryMs: 0,
      dailyTime: '', syncUrl: 'http://127.0.0.1:' + receiver.address().port, alertUrl: '' })
    base = 'http://127.0.0.1:' + (await bridge.start()).port
  }
  t.after(async () => {
    await bridge.stop()
    await rm(rootDir, { recursive: true })
  })
  async function call(route, body) {
    const response = await fetch(base + route, body && { method: 'POST', body: JSON.stringify(body) })
    assert.equal(response.status, 200)
    return response.json()
  }
  await mkdir(path.join(rootDir, '商品'))
  await writeFile(path.join(rootDir, '商品', 'a.mp4'), 'video')
  await writeFile(path.join(rootDir, '00_光合发布总对照表.csv'), '文件名,短标题,成片ID,淘宝商品ID\na.mp4,标题,C1,001')
  await launch()
  const { jobId } = await call('/commands', { type: 'START_BATCH' })
  const { command } = await call('/bridge/poll')
  const key = encodeURIComponent(command.batches[0].key)
  const video = await fetch(base + '/bridge/file?jobId=' + jobId + '&batchKey=' + key + '&index=0')
  assert.equal(await video.text(), 'video')
  const done = { event: 'BATCH_DONE', jobId, batchKey: command.batches[0].key }
  await Promise.all([call('/bridge/report', done), call('/bridge/report', done)])
  const record = JSON.parse(await read('ledger/publish-ledger.jsonl'))
  assert.equal(record.candidateId, 'C1')
  assert.equal(record.originalFileName, 'a.mp4')
  await sleep(20)
  const run = (await call('/bridge/poll')).command
  assert.equal(run.type, 'COLLECT_WORKS')
  assert.ok(run.sinceTime)
  await call('/commands', { type: 'COLLECT_WORKS', sinceTime: run.sinceTime })
  assert.equal((await call('/bridge/poll')).command, null)
  const payload = { meta: { commandId: run.id }, items: [{ title: '标题', workId: '123' }] }
  const collect = () => call('/bridge/report', { event: 'WORKS_COLLECTED', payload })
  await collect()
  assert.equal((await call('/bridge/poll')).command.sinceTime, run.sinceTime)
  assert.equal((await call('/sync/replay', {})).failed, 1)
  assert.equal((await files('outbox/pending')).length, 1)
  const [snap] = await files('snapshots')
  assert.deepEqual(JSON.parse(await read('snapshots/' + snap)), payload)
  online = true
  assert.equal((await call('/sync/replay', {})).sent, 1)
  assert.ok(requests[0].headers['idempotency-key'])
  assert.equal(requests[0].headers['idempotency-key'], requests.at(-1).headers['idempotency-key'])
  assert.equal((await files('outbox/pending')).length, 0)
  online = false
  await collect()
  await bridge.stop()
  online = true
  await launch()
  for (let i = 0; i < 50 && (await files('outbox/sent')).length < 2; i++) await sleep(10)
  assert.equal((await files('outbox/sent')).length, 2)
  await collect()
  await call('/sync/replay', {})
  assert.equal(JSON.parse(requests.at(-1).body).items[0].taobaoItemId, '001')
  const [log] = await files('logs')
  assert.match(log, /^events-\d{4}-\d\d-\d\d.jsonl$/)
  assert.match(await read('logs/' + log), /SYNC_FAILED[\s\S]+SYNC_SENT/)
})

test('每日刷新与审核中最多六次复采', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date(2026, 1, 2, 8, 59, 59) })
  const cmds = []
  const scheduler = createScheduler(c => cmds.push(c), () => {}, { retryMs: 0 })
  scheduler.start()
  scheduler.schedule('start')
  t.mock.timers.tick(1000)
  assert.equal(cmds.shift().scope, 'all')
  t.mock.timers.tick(1799000)
  for (let i = 0; i < 7; i++) {
    const cmd = cmds.shift()
    assert.equal(cmd.sinceTime, 'start')
    scheduler.collected(cmd.id, [{ auditStatus: '公域审核中' }])
    t.mock.timers.tick(3600000)
  }
  assert.equal(cmds.length, 0)
  scheduler.stop()
})
