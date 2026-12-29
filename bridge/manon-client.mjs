import { execFile } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdir, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const TOKEN_TTL_MS = 6 * 24 * 60 * 60 * 1000
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.mkv', '.avi', '.webm', '.m4v'])

export function deriveBaseUrl(baseUrl, syncUrl) {
  const raw = String(baseUrl || '').trim()
  if (raw) return raw.replace(/\/+$/, '')
  const sync = String(syncUrl || '').trim()
  if (!sync) return ''
  return new URL(sync).origin
}

async function hasVideoFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (entry.isFile() && VIDEO_EXTS.has(path.extname(entry.name).toLowerCase())) return true
    if (entry.isDirectory() && await hasVideoFiles(path.join(dir, entry.name))) return true
  }
  return false
}

async function defaultExtractZip(zipPath, destDir) {
  await mkdir(destDir, { recursive: true })
  if (process.platform === 'win32') {
    await execFileAsync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      'Expand-Archive -LiteralPath $args[0] -DestinationPath $args[1] -Force',
      '--', zipPath, destDir
    ], { windowsHide: true })
    return
  }
  await execFileAsync('unzip', ['-o', zipPath, '-d', destDir])
}

export function createManonClient({
  baseUrl = '', syncUrl = '', token = '', username = '', password = '',
  fetchImpl = fetch, extractZip = defaultExtractZip, pollIntervalMs = 2000, pollTimeoutMs = 10 * 60 * 1000
} = {}) {
  const origin = deriveBaseUrl(baseUrl, syncUrl)
  const resolvedSyncUrl = String(syncUrl || '').trim() || (origin ? `${origin}/api/guanghe/works/sync` : '')
  const hasLogin = Boolean(origin && username && password)
  let cachedJwt = ''
  let cachedAt = 0
  let inflightLogin = null

  async function login() {
    if (!hasLogin) throw new Error('未配置 MANON_BASE_URL / MANON_USERNAME / MANON_PASSWORD')
    const res = await fetchImpl(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ username, password })
    })
    if (!res.ok) throw new Error(`ManonGuangHe 登录失败 (${res.status})`)
    const data = await res.json().catch(() => null)
    if (!data?.token) throw new Error('ManonGuangHe 登录未返回 token')
    cachedJwt = String(data.token)
    cachedAt = Date.now()
    return cachedJwt
  }

  async function getAuthHeaders(forceRefresh = false) {
    if (token) {
      return { 'X-Agent-Token': token, Authorization: `Bearer ${token}` }
    }
    if (!hasLogin) return {}
    if (!forceRefresh && cachedJwt && Date.now() - cachedAt < TOKEN_TTL_MS) {
      return { Authorization: `Bearer ${cachedJwt}` }
    }
    if (!inflightLogin) {
      inflightLogin = login().finally(() => { inflightLogin = null })
    }
    const jwt = await inflightLogin
    return { Authorization: `Bearer ${jwt}` }
  }

  async function authedFetch(url, init = {}) {
    const run = async force => {
      const auth = await getAuthHeaders(force)
      return fetchImpl(url, { ...init, headers: { ...(init.headers || {}), ...auth } })
    }
    const res = await run(false)
    if (res.status === 401 && hasLogin && !token) {
      return run(true)
    }
    return res
  }

  async function pullBundle({ date, rootDir, force = false } = {}) {
    if (!origin) throw new Error('未配置 MANON_BASE_URL 或 MANON_SYNC_URL')
    if (!rootDir) throw new Error('未配置发布包保存目录 rootDir')
    const batchDate = String(date || '').trim()
    const folderName = batchDate ? `光合发布包_${batchDate}` : `光合发布包_${new Date().toISOString().slice(0, 10)}`
    const targetDir = path.join(rootDir, folderName)

    if (!force && await hasVideoFiles(targetDir)) {
      return { ok: true, skipped: true, batchDate, targetDir }
    }

    const createRes = await authedFetch(`${origin}/api/guanghe/bundle-jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify(batchDate ? { batchDate } : {})
    })
    if (!createRes.ok) {
      const msg = await createRes.text().catch(() => '')
      throw new Error(`触发打包失败 (${createRes.status}): ${msg.slice(0, 200)}`)
    }
    const job = await createRes.json()
    const jobId = job?.jobId || job?.id
    if (!jobId) throw new Error('打包接口未返回 jobId')

    const deadline = Date.now() + pollTimeoutMs
    let status = job
    while (status?.status !== 'ready') {
      if (status?.status === 'failed' || status?.status === 'error') {
        throw new Error(`远端打包失败: ${status?.message || status?.error || '未知错误'}`)
      }
      if (Date.now() > deadline) throw new Error('等待远端打包超时')
      await new Promise(resolve => setTimeout(resolve, pollIntervalMs))
      const pollRes = await authedFetch(`${origin}/api/guanghe/bundle-jobs/${encodeURIComponent(jobId)}`, {
        signal: AbortSignal.timeout(15000)
      })
      if (!pollRes.ok) throw new Error(`查询打包进度失败 (${pollRes.status})`)
      status = await pollRes.json()
    }

    await mkdir(rootDir, { recursive: true })
    const zipPath = path.join(rootDir, `.tmp-${jobId}.zip`)
    try {
      const fileRes = await authedFetch(`${origin}/api/guanghe/bundle-jobs/${encodeURIComponent(jobId)}/file`, {
        signal: AbortSignal.timeout(10 * 60 * 1000)
      })
      if (!fileRes.ok || !fileRes.body) throw new Error(`下载发布包失败 (${fileRes.status})`)
      await pipeline(Readable.fromWeb(fileRes.body), createWriteStream(zipPath))
      await extractZip(zipPath, targetDir)
    } finally {
      await rm(zipPath, { force: true }).catch(() => {})
    }
    return {
      ok: true, skipped: false, batchDate: status.batchDate || batchDate,
      jobId, targetDir, total: status.total ?? null
    }
  }

  return {
    baseUrl: origin,
    syncUrl: resolvedSyncUrl,
    canAuth: Boolean(token || hasLogin),
    getAuthHeaders,
    authedFetch,
    pullBundle
  }
}
