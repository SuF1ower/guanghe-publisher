import { appendFile, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { alert } from './alert.mjs'

const defaultDir = fileURLToPath(new URL('./data/', import.meta.url))
export const localDate = (date = new Date()) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10)

export function createLedgerStore({ dataDir = defaultDir, syncUrl, token, getAuthHeaders, deliver, alertUrl } = {}) {
  const file = (...parts) => path.join(dataDir, ...parts)
  const ledger = file('ledger', 'publish-ledger.jsonl')
  const pending = file('outbox', 'pending')
  const sent = file('outbox', 'sent')
  const mappings = []
  const log = entry => appendFile(file('logs', 'events-' + localDate() + '.jsonl'),
    JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n')
  const notify = event => alert(log, event, alertUrl)

  async function init() {
    for (const dir of [pending, sent, file('ledger'), file('snapshots'), file('logs')]) {
      await mkdir(dir, { recursive: true })
    }
    // Restore a fully written outbox entry interrupted before its atomic rename.
    for (const name of await readdir(file('outbox'))) {
      if (!/^\d+-[\da-f-]{36}\.tmp$/.test(name)) continue
      const src = file('outbox', name)
      const data = await readFile(src, 'utf8')
      try { JSON.parse(data) } catch {
        await log({ event: 'INCOMPLETE_OUTBOX', name })
        continue
      }
      await rename(src, path.join(pending, name.replace(/\.tmp$/, '.json')))
    }
    const lines = await readFile(ledger, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error
      return ''
    })
    for (const line of lines.split('\n')) if (line.trim()) mappings.push(JSON.parse(line))
  }

  async function publish(job, batch, titles) {
    const clean = new Map()
    if (Array.isArray(titles)) {
      for (const row of titles) {
        if (typeof row?.cleanTitle === 'string') clean.set(row.originalFileName, row.cleanTitle.trim())
      }
    }
    const uploadedAt = new Date().toISOString()
    const records = batch.files.map(f => ({
      batchDate: job.batchDate, candidateId: f.candidateId || '', taobaoItemId: f.taobaoItemId || '',
      folderName: batch.folderName, originalFileName: f.fileName,
      cleanTitle: clean.get(f.fileName) || f.shortTitle || path.parse(f.fileName).name, uploadedAt
    }))
    await appendFile(ledger, records.map(r => JSON.stringify(r) + '\n').join(''), { flush: true })
    mappings.push(...records)
  }

  function enrich(item) {
    const matches = mappings.filter(r =>
      (!item.sourceFolderName || item.sourceFolderName === r.folderName) &&
      (item.sourceFileName ? item.sourceFileName === r.originalFileName : item.title?.trim() === r.cleanTitle))
    if (matches.length !== 1) return item
    const r = matches[0]
    return { ...item, sourceFileName: r.originalFileName, sourceFolderName: r.folderName,
      candidateId: r.candidateId || item.candidateId || '', taobaoItemId: r.taobaoItemId || item.taobaoItemId || '' }
  }

  async function capture(payload) {
    const now = new Date()
    const stamp = localDate(now).replaceAll('-', '') + '-' + now.toTimeString().slice(0, 8).replaceAll(':', '')
    const id = now.getTime() + '-' + randomUUID()
    const snapshot = file('snapshots', 'works-' + stamp)
    const raw = JSON.stringify(payload)
    try {
      await writeFile(snapshot + '.json', raw, { flag: 'wx' })
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      await writeFile(snapshot + '-' + id + '.json', raw, { flag: 'wx' })
    }
    if (payload.meta?.complete === false || !payload.items.length) return
    const body = JSON.stringify({ ...payload, items: payload.items.map(enrich) })
    await writeFile(file('outbox', id + '.tmp'), body, { flush: true })
    await rename(file('outbox', id + '.tmp'), path.join(pending, id + '.json'))
  }

  async function drain() {
    const result = { sent: 0, failed: 0, pending: 0 }
    const names = (await readdir(pending)).filter(name => name.endsWith('.json')).sort()
    for (const name of names) {
      if (!deliver && !syncUrl) break
      const src = path.join(pending, name)
      try {
        const rawBody = await readFile(src, 'utf8')
        if (deliver) {
          const ack = await deliver(rawBody, name.slice(0, -5))
          if (ack?.ok === false || ack?.success === false) throw new Error()
        } else {
          const sendOnce = async forceRefresh => {
            const auth = getAuthHeaders
              ? await getAuthHeaders(forceRefresh)
              : (token ? { 'X-Agent-Token': token, Authorization: 'Bearer ' + token } : {})
            return fetch(syncUrl, {
              method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
              headers: { 'Content-Type': 'application/json', 'Idempotency-Key': name.slice(0, -5), ...auth },
              body: rawBody
            })
          }
          let response = await sendOnce(false)
          if (response.status === 401 && getAuthHeaders) response = await sendOnce(true)
          if (!response.ok) throw new Error()
          const ack = await response.json().catch(() => null)
          if (ack?.ok === false || ack?.success === false) throw new Error()
        }
        await rename(src, path.join(sent, name))
      } catch {
        result.failed++
        await log({ event: 'SYNC_FAILED', name })
        continue
      }
      result.sent++
      await log({ event: 'SYNC_SENT', name })
    }
    result.pending = names.length - result.sent
    if (result.failed) await notify('SYNC_FAILED')
    return result
  }
  let tail = Promise.resolve()
  function replay() {
    tail = tail.then(drain, drain)
    return tail
  }
  return { idle: () => tail, init, log, notify, publish, capture, replay }
}
