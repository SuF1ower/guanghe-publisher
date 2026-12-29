import http from 'node:http'
import path from 'node:path'
import { createReadStream, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { stat } from 'node:fs/promises'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { scanLocalBatches } from './batch-scanner.mjs'

import { createLedgerStore, localDate } from './ledger-store.mjs'
import { createManonClient } from './manon-client.mjs'
import { createScheduler } from './sync-scheduler.mjs'
import { createSshSync } from './ssh-sync.mjs'

const ALLOWED_ORIGIN = 'https://creator.guanghe.taobao.com'

function json(res, status, data, origin) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8' }
  if (origin === ALLOWED_ORIGIN) {
    headers['Access-Control-Allow-Origin'] = ALLOWED_ORIGIN
    headers['Access-Control-Allow-Private-Network'] = 'true'
  }
  res.writeHead(status, headers)
  res.end(JSON.stringify(data))
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 10 * 1024 * 1024) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  return text ? JSON.parse(text) : {}
}

export function createBridgeServer({ rootDir = '', host = '127.0.0.1', port = 17891, ...options } = {}) {
  // Legacy node:test callers without a dataDir must never queue fixtures for a real receiver.
  const temporary = !options.dataDir && process.env.NODE_TEST_CONTEXT
    ? mkdtempSync(path.join(tmpdir(), 'gh-bridge-')) : null
  const manon = createManonClient({
    baseUrl: options.baseUrl, syncUrl: options.syncUrl, token: options.token,
    username: options.username, password: options.password,
    fetchImpl: options.fetchImpl, extractZip: options.extractZip,
    pollIntervalMs: options.pollIntervalMs, pollTimeoutMs: options.pollTimeoutMs
  })
  const sshSync = createSshSync({
    host: options.sshHost, port: options.sshPort, user: options.sshUser,
    password: options.sshPassword, keyPath: options.sshKeyPath, dbPath: options.sshDbPath,
    remotePython: options.sshPython, strictHostKey: options.sshStrictHostKey, runner: options.sshRunner
  })
  const deliver = sshSync.enabled ? sshSync.sync : undefined
  const store = createLedgerStore(temporary
    ? { ...options, syncUrl: manon.syncUrl, getAuthHeaders: manon.canAuth ? manon.getAuthHeaders : undefined, deliver, dataDir: temporary, alertUrl: '' }
    : { ...options, syncUrl: manon.syncUrl, getAuthHeaders: manon.canAuth ? manon.getAuthHeaders : undefined, deliver })
  const queue = []
  const jobs = new Map()
  const history = []
  const defaultRoot = rootDir
  let lastPollAt = 0
  let latestStatus = { state: 'IDLE', message: '等待指令' }
  let latestWorks = null
  let collection = null

  const pushHistory = entry => {
    history.push({ at: new Date().toISOString(), ...entry })
    if (history.length > 50) history.shift()
  }

  let draining
  function retry() {
    if (!draining) draining = store.replay().catch(() => console.error('补偿队列读取失败'))
      .finally(() => { draining = null })
    return draining
  }
  function enqueue(cmd, entry = { event: 'ENQUEUE', cmd }) {
    queue.push(cmd)
    pushHistory(entry)
    return store.log(entry).catch(() => console.error('入队日志写入失败'))
  }
  async function enqueueStartBatch(body = {}) {
    const id = crypto.randomUUID()
    const dir = String(body.rootDir || defaultRoot || '').trim()
    if (!dir) throw new Error('请提供 rootDir 或启动时指定 --root')
    const scanned = await scanLocalBatches(dir, {
      date: body.date || '', maxBatchSize: body.maxBatchSize ?? 30
    })
    const jobId = id
    jobs.set(jobId, { ...scanned, batchDate: body.date || scanned.matchedDateDir || localDate(),
      startedAt: new Date(Math.floor(Date.now() / 1000) * 1000).toISOString() })
    const cmd = {
      id, type: 'START_BATCH', jobId,
      matchedDateDir: scanned.matchedDateDir,
      batches: scanned.batches.map(b => ({
        key: b.key, folderName: b.folderName, part: b.part,
        claim: b.files.every(f => f.claim === b.files[0].claim) ? b.files[0].claim : '',
        files: b.files.map(({ fullPath, relativePath, ...file }) => file)
      })),
      config: {
        maxBatchSize: body.maxBatchSize ?? 30,
        claim: body.claim || '',
        productMode: body.productMode || options.pullProductMode || 'recommend_first',
        productWaitMs: body.productWaitMs ?? 30000,
        autoPublish: body.autoPublish ?? false
      }
    }
    await enqueue(cmd, { event: 'ENQUEUE', type: 'START_BATCH', jobId, batches: cmd.batches.length })
    return {
      ok: true, id, jobId, matchedDateDir: scanned.matchedDateDir,
      batches: cmd.batches.map(b => ({ key: b.key, folderName: b.folderName, count: b.files.length }))
    }
  }

  async function pullDailyBundle(body = {}) {
    const date = String(body.date || localDate()).trim()
    const root = String(body.rootDir || defaultRoot || '').trim()
    await store.log({ event: 'PULL_START', date, rootDir: root })
    try {
      const pulled = await manon.pullBundle({ date, rootDir: root, force: Boolean(body.force) })
      await store.log({ event: 'PULL_DONE', ...pulled })
      let started = null
      const autoStart = body.autoStart ?? Boolean(options.pullAutoStart)
      if (autoStart && !pulled.skipped) {
        started = await enqueueStartBatch({
          rootDir: pulled.targetDir,
          date: pulled.batchDate || date,
          autoPublish: body.autoPublish ?? Boolean(options.pullAutoPublish),
          productMode: body.productMode || options.pullProductMode || 'recommend_first',
          maxBatchSize: body.maxBatchSize ?? 30,
          claim: body.claim || ''
        })
      }
      return { ok: true, pulled, started }
    } catch (error) {
      await store.log({ event: 'PULL_FAILED', date, error: error.message || '拉包失败' })
      void store.notify('PULL_FAILED').catch(() => {})
      throw error
    }
  }

  const scheduler = createScheduler(cmd => void enqueue(cmd), retry, {
    ...options,
    onPull: () => pullDailyBundle().catch(err => console.error('定时拉包失败:', err.message))
  })

  async function report(body) {
    latestStatus = { event: body.event || 'STATUS', state: body.state || '', message: body.message || '',
      jobId: body.jobId || '', batchKey: body.batchKey || '' }
    if (body.event === 'STOPPED' || (collection &&
        [body.commandId, body.payload?.meta?.commandId].includes(collection.id))) collection = null
    pushHistory(latestStatus)
    await store.log(latestStatus)
    if (body.event === 'ERROR' || body.event === 'PAUSED_CAPTCHA') {
      void store.notify(body.event).catch(() => console.error('告警失败'))
    }
    if (body.event === 'BATCH_DONE') {
      const job = jobs.get(body.jobId)
      const batch = job?.batches.find(b => b.key === body.batchKey)
      if (batch && !batch.published) {
        batch.published = store.publish(job, batch, body.titles).then(() => scheduler.schedule(job.startedAt))
          .catch(error => { batch.published = null; throw error })
      }
      await batch?.published
    }
    if (Array.isArray(body.payload?.items)) {
      await store.capture(body.payload)
      latestWorks = body.payload
      scheduler.collected(body.payload.meta?.commandId, body.payload.items)
      void store.replay().catch(() => console.error('补偿队列读取失败'))
    }
  }

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': origin === ALLOWED_ORIGIN ? ALLOWED_ORIGIN : '',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Allow-Private-Network': 'true'
      })
      return res.end()
    }
    const url = new URL(req.url, `http://${host}:${port}`)
    try {
      if (req.method === 'GET' && url.pathname === '/health') {
        return json(res, 200, {
          ok: true, rootDir: defaultRoot,
          connected: Date.now() - lastPollAt < 10000,
          lastPollAt: lastPollAt ? new Date(lastPollAt).toISOString() : null,
          pendingCommands: queue.length, latestStatus
        }, origin)
      }
      if (req.method === 'GET' && url.pathname === '/status') {
        return json(res, 200, {
          connected: Date.now() - lastPollAt < 10000,
          lastPollAt: lastPollAt ? new Date(lastPollAt).toISOString() : null,
          latestStatus, history,
          latestWorksSummary: latestWorks ? {
            count: latestWorks.items?.length ?? 0, meta: latestWorks.meta ?? null
          } : null
        }, origin)
      }
      if (req.method === 'GET' && url.pathname === '/works/latest') {
        return json(res, 200, latestWorks || { meta: null, items: [] }, origin)
      }
      if (req.method === 'POST' && url.pathname === '/commands') {
        const body = await readBody(req)
        const id = crypto.randomUUID()
        if (body.type === 'OPEN_PAGE') {
          if (!['batch', 'workspace'].includes(body.target)) {
            return json(res, 400, { error: 'target 必须为 batch 或 workspace' }, origin)
          }
          const cmd = { id, type: 'OPEN_PAGE', target: body.target }
          await enqueue(cmd)
          return json(res, 200, { ok: true, id, command: cmd }, origin)
        }
        if (body.type === 'START_BATCH') {
          const result = await enqueueStartBatch(body)
          return json(res, 200, result, origin)
        }
        if (body.type === 'PULL_BUNDLE') {
          const result = await pullDailyBundle(body)
          return json(res, 200, result, origin)
        }
        if (body.type === 'COLLECT_WORKS') {
          const cmd = { id, type: 'COLLECT_WORKS', scope: body.scope === 'current' ? 'current' : 'all' }
          if (body.sinceTime != null) {
            if (!Number.isFinite(new Date(body.sinceTime).getTime())) throw new Error('sinceTime 无效')
            cmd.sinceTime = body.sinceTime
          }
          await enqueue(cmd)
          return json(res, 200, { ok: true, id, command: cmd }, origin)
        }
        if (body.type === 'STOP') {
          const cmd = { id, type: 'STOP' }
          await enqueue(cmd)
          return json(res, 200, { ok: true, id, command: cmd }, origin)
        }
        return json(res, 400, { error: '不支持的指令类型' }, origin)
      }
      if (req.method === 'GET' && url.pathname === '/bridge/poll') {
        lastPollAt = Date.now()
        // Do not reload an active collection when several batches mature together.
        const busy = collection && Date.now() - collection.at < 30 * 60 * 1000
        const index = queue.findIndex(cmd => !busy || cmd.type !== 'COLLECT_WORKS')
        const command = index < 0 ? null : queue.splice(index, 1)[0]
        if (command?.type === 'COLLECT_WORKS') collection = { id: command.id, at: Date.now() }
        return json(res, 200, { command }, origin)
      }
      if (req.method === 'GET' && url.pathname === '/bridge/file') {
        const job = jobs.get(url.searchParams.get('jobId'))
        const batch = job?.batches.find(b => b.key === url.searchParams.get('batchKey'))
        const file = batch?.files[Number(url.searchParams.get('index'))]
        if (!file) return json(res, 404, { error: '文件不存在' }, origin)
        const info = await stat(file.fullPath)
        const headers = { 'Content-Type': file.mimeType, 'Content-Length': String(info.size) }
        if (origin === ALLOWED_ORIGIN) {
          headers['Access-Control-Allow-Origin'] = ALLOWED_ORIGIN
          headers['Access-Control-Allow-Private-Network'] = 'true'
        }
        res.writeHead(200, headers)
        return createReadStream(file.fullPath).pipe(res)
      }
      if (req.method === 'POST' && url.pathname === '/bridge/report') {
        const body = await readBody(req)
        await report(body)
        return json(res, 200, { ok: true }, origin)
      }
      if (req.method === 'POST' && url.pathname === '/sync/replay') {
        const result = await store.replay()
        return json(res, 200, { ok: !result.pending, ...result }, origin)
      }
      return json(res, 404, { error: 'Not Found' }, origin)
    } catch (error) {
      await store.log({ event: 'ERROR', route: url.pathname }).catch(() => {})
      return json(res, 400, { error: error.message || '请求处理失败' }, origin)
    }
  })

  return {
    server,
    async start() {
      await store.init()
      scheduler.start()
      void retry()
      return new Promise(resolve => server.listen(port, host, () => resolve(server.address())))
    },
    async stop() {
      scheduler.stop()
      await new Promise(resolve => server.close(resolve))
      await store.idle()
      if (temporary) rmSync(temporary, { recursive: true, force: true })
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2)
  const getArg = flag => {
    const i = args.indexOf(flag)
    return i >= 0 ? args[i + 1] : ''
  }
  const rootDir = getArg('--root') || process.env.GUANGHE_ROOT || ''
  const port = Number(getArg('--port') || process.env.GUANGHE_BRIDGE_PORT || 17891)
  const env = process.env
  const bridge = createBridgeServer({ rootDir, port, dataDir: env.GUANGHE_DATA_DIR || undefined,
    baseUrl: env.MANON_BASE_URL, syncUrl: env.MANON_SYNC_URL, token: env.MANON_SYNC_TOKEN,
    username: env.MANON_USERNAME, password: env.MANON_PASSWORD,
    firstDelayMs: Number(env.FIRST_DELAY_MS || 1800000), followupMs: Number(env.FOLLOWUP_MS || 3600000),
    maxRetries: Number(env.MAX_RETRIES || 6), dailyTime: env.DAILY_TIME, retryMs: Number(env.RETRY_MS || 60000),
    pullTime: env.PULL_TIME || '', pullAutoStart: env.PULL_AUTO_START === 'true',
    pullAutoPublish: env.PULL_AUTO_PUBLISH === 'true', pullProductMode: env.PULL_PRODUCT_MODE || 'recommend_first',
    sshHost: env.SSH_HOST || '', sshPort: Number(env.SSH_PORT || 22), sshUser: env.SSH_USER || '',
    sshPassword: env.SSH_PASSWORD || '', sshKeyPath: env.SSH_KEY_PATH || '', sshDbPath: env.SSH_DB_PATH || '',
    sshPython: env.SSH_PYTHON || 'python3', sshStrictHostKey: env.SSH_STRICT_HOST_KEY || 'accept-new',
    alertUrl: env.ALERT_WEBHOOK_URL || ''
  })
  const addr = await bridge.start()
  console.log(`Guanghe Local Bridge listening on http://${addr.address}:${addr.port}`)
  if (rootDir) console.log(`Default rootDir: ${path.resolve(rootDir)}`)
}
