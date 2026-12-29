import { MSG, CREATOR, BATCH, WORKSPACE, DEFAULTS } from '../shared/constants.js'

const CONFIG_KEY = 'bridgeConfig'
const JOB_KEY = 'bridgeActiveJob'
const ALARM = 'guanghe-bridge-poll'

let connected = false
let lastError = ''
let timer = null
let polling = false
let dispatching = false

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function getConfig() {
  const { [CONFIG_KEY]: saved } = await chrome.storage.local.get(CONFIG_KEY)
  return {
    enabled: Boolean(saved?.enabled ?? DEFAULTS.bridgeEnabled),
    url: saved?.url || DEFAULTS.bridgeUrl
  }
}

export async function getBridgeStatus() {
  const config = await getConfig()
  return { ...config, connected, lastError }
}

export async function setBridgeConfig(patch) {
  const current = await getConfig()
  const next = { ...current, ...patch }
  await chrome.storage.local.set({ [CONFIG_KEY]: next })
  if (next.enabled) startPolling()
  else stopPolling()
  return getBridgeStatus()
}

export async function reportToBridge(body) {
  const config = await getConfig()
  if (!config.enabled) return
  try {
    await fetch(config.url + '/bridge/report', {
      method: 'POST', credentials: 'omit', signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
  } catch {}
}

async function ensureTab(path, refresh = false) {
  const targetUrl = CREATOR + path
  const tabs = await chrome.tabs.query({ url: CREATOR + '/*' })
  let tab = tabs.find(t => new URL(t.url).pathname.replace(/\/$/, '') === path)
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true })
    if (refresh) {
      const status = await chrome.tabs.sendMessage(tab.id, { type: 'GH_WORKSPACE_BUSY' }, { frameId: 0 })
        .catch(() => null)
      if (status?.busy) throw new Error('作品页已有任务，请稍后重试')
      await chrome.tabs.reload(tab.id)
      await sleep(300)
    }
  } else {
    tab = await chrome.tabs.create({ url: targetUrl, active: true })
  }
  for (let i = 0; i < 40; i++) {
    const info = await chrome.tabs.get(tab.id)
    if (info.status === 'complete') return tab.id
    await sleep(300)
  }
  return tab.id
}

async function sendWithRetry(tabId, message, attempts = 15, allowReload = true) {
  for (let i = 0; i < attempts; i++) {
    try {
      const reply = await chrome.tabs.sendMessage(tabId, message, { frameId: 0 })
      if (reply?.accepted) return true
    } catch {}
    await sleep(400)
  }
  if (allowReload) {
    await chrome.tabs.reload(tabId)
    for (let i = 0; i < 40; i++) {
      const info = await chrome.tabs.get(tabId)
      if (info.status === 'complete') break
      await sleep(300)
    }
    return sendWithRetry(tabId, message, 15, false)
  }
  return false
}

export async function dispatchNextBatch() {
  if (dispatching) return
  dispatching = true
  try {
    const { [JOB_KEY]: job } = await chrome.storage.local.get(JOB_KEY)
    if (!job) return
    const next = job.batches.find(b => !job.completed.includes(b.key))
    if (!next) {
      await chrome.storage.local.remove(JOB_KEY)
      await reportToBridge({ event: 'ALL_DONE', jobId: job.jobId, state: 'ALL_DONE', message: '全部批次已完成' })
      return
    }
    const config = await getConfig()
    const tabId = await ensureTab(BATCH)
    job.tabId = tabId
    job.batchKey = next.key
    job.verifying = false
    await chrome.storage.local.set({ [JOB_KEY]: job })
    const ok = await sendWithRetry(tabId, {
      type: MSG.BRIDGE_RUN_BATCH,
      bridgeUrl: config.url,
      jobId: job.jobId,
      batch: next,
      config: { ...job.config, claim: job.config.claim || next.claim || '内容无需标注' },
      doneCount: job.completed.length,
      totalCount: job.batches.length
    })
    if (!ok) {
      await reportToBridge({ event: 'ERROR', jobId: job.jobId, state: 'ERROR', message: '无法连接批量发布页脚本' })
    }
  } finally {
    dispatching = false
  }
}

export async function handleBridgeReport(body) {
  if (body.event === 'VERIFY' || body.event === 'PAUSED_CAPTCHA') {
    const { [JOB_KEY]: job } = await chrome.storage.local.get(JOB_KEY)
    if (job && job.jobId === body.jobId && job.batchKey === body.batchKey) {
      job.verifying = body.event === 'VERIFY'
      await chrome.storage.local.set({ [JOB_KEY]: job })
    }
  }
  if (body.event === 'BATCH_DONE' && body.batchKey) {
    const { titleMappings = [], [JOB_KEY]: job } = await chrome.storage.local.get(['titleMappings', JOB_KEY])
    const batch = job?.batches.find(b => b.key === body.batchKey)
    if (batch && job.jobId === body.jobId) {
      const names = new Set(batch.files?.map(file => file.fileName))
      const titles = titleMappings.filter(row => row.folderName === batch.folderName && names.has(row.originalFileName))
        .map(({ originalFileName, cleanTitle }) => ({ originalFileName, cleanTitle }))
      body = { ...body, titles }
    }
  }
  await reportToBridge(body)
  if (body.event === 'BATCH_DONE' && body.batchKey) {
    const { [JOB_KEY]: job } = await chrome.storage.local.get(JOB_KEY)
    if (job && job.jobId === body.jobId && !job.completed.includes(body.batchKey)) {
      job.completed.push(body.batchKey)
      await chrome.storage.local.set({ [JOB_KEY]: job })
    }
  } else if ((body.event === 'ERROR' && body.jobId) || body.event === 'ALL_DONE') {
    await chrome.storage.local.remove(JOB_KEY)
  }
}

async function execute(cmd) {
  if (cmd.type === 'OPEN_PAGE') {
    await ensureTab(cmd.target === 'workspace' ? WORKSPACE : BATCH)
    return reportToBridge({ event: 'OPENED', state: 'IDLE', message: '已打开 ' + cmd.target })
  }
  if (cmd.type === 'START_BATCH') {
    await chrome.storage.local.set({
      [JOB_KEY]: { jobId: cmd.jobId, batches: cmd.batches, config: cmd.config, completed: [] }
    })
    return dispatchNextBatch()
  }
  if (cmd.type === 'COLLECT_WORKS') {
    try {
      const tabId = await ensureTab(WORKSPACE, cmd.scope !== 'current')
      const ok = await sendWithRetry(tabId, { type: MSG.BRIDGE_COLLECT_WORKS, scope: cmd.scope,
        sinceTime: cmd.sinceTime, commandId: cmd.id }, 15, false)
      if (!ok) throw new Error('无法连接作品管理页脚本')
    } catch (error) {
      await reportToBridge({ event: 'ERROR', state: 'ERROR', commandId: cmd.id, message: error.message })
    }
    return
  }
  if (cmd.type === 'STOP') {
    await chrome.storage.local.remove(JOB_KEY)
    const tabs = await chrome.tabs.query({ url: CREATOR + '/*' })
    for (const tab of tabs) {
      void chrome.tabs.sendMessage(tab.id, { type: MSG.BRIDGE_STOP }, { frameId: 0 }).catch(() => {})
    }
    return reportToBridge({ event: 'STOPPED', state: 'IDLE', message: '已停止当前任务' })
  }
}

export async function pollOnce() {
  if (polling) return
  const config = await getConfig()
  if (!config.enabled) return
  polling = true
  try {
    const res = await fetch(config.url + '/bridge/poll', {
      credentials: 'omit', signal: AbortSignal.timeout(4000)
    })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const data = await res.json()
    connected = true
    lastError = ''
    if (data?.command) await execute(data.command)
  } catch (error) {
    connected = false
    lastError = error.message || '未连接'
  } finally {
    polling = false
  }
}

export function startPolling() {
  chrome.alarms?.create(ALARM, { periodInMinutes: 1 })
  if (!timer) timer = setInterval(() => void pollOnce(), 2500)
  void pollOnce()
}

export function stopPolling() {
  chrome.alarms?.clear(ALARM)
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  connected = false
}

// A full navigation destroys the publishing content script before its next route check.
export async function workspaceRedirect(tabId, url) {
  if (!url || url.split(/[?#]/)[0].replace(/\/$/, '') !== CREATOR + WORKSPACE) return
  const { [JOB_KEY]: job } = await chrome.storage.local.get(JOB_KEY)
  if (!job?.verifying || job.tabId !== tabId) return
  job.verifying = false
  await chrome.storage.local.set({ [JOB_KEY]: job })
  if (!job.completed.includes(job.batchKey)) {
    await handleBridgeReport({ event: 'BATCH_DONE', state: 'BATCH_DONE', jobId: job.jobId,
      batchKey: job.batchKey, message: '发布后已跳转作品管理页' })
  }
  await sleep(DEFAULTS.batchDelay)
  const current = (await chrome.storage.local.get(JOB_KEY))[JOB_KEY]
  if (current?.jobId === job.jobId && current.batchKey === job.batchKey) await dispatchNextBatch()
}

export function initBridge() {
  chrome.tabs.onUpdated.addListener((tabId, change) => {
    if (change.url) void workspaceRedirect(tabId, change.url)
  })
  chrome.alarms?.onAlarm.addListener(alarm => {
    if (alarm.name === ALARM) void pollOnce()
  })
  void getConfig().then(cfg => { if (cfg.enabled) startPolling() })
}
