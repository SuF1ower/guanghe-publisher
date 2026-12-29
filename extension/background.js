import { MSG, CREATOR } from './src/shared/constants.js'
import {
  initBridge, getBridgeStatus, setBridgeConfig, handleBridgeReport, dispatchNextBatch
} from './src/background/bridge-client.js'

initBridge()

async function postWorks({ url, headers, payload }) {
  const failure = error => ({ ok: false, status: 0, bodyPreview: '', error })
  try {
    const { workSync } = await chrome.storage.local.get('workSync')
    if (!workSync || workSync.url !== url || new URL(url).protocol !== 'https:' ||
        JSON.stringify(workSync.headers) !== JSON.stringify(headers) || !payload?.items?.length) {
      return failure('请检查已保存的 HTTPS 地址、请求头及采集数据')
    }
    const response = await fetch(url, {
      method: 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    const reader = response.body?.getReader()
    const chunk = await reader?.read()
    void reader?.cancel().catch(() => {})
    return {
      ok: response.ok, status: response.status,
      bodyPreview: new TextDecoder().decode(chunk?.value?.subarray(0, 2048)).slice(0, 500),
      error: response.ok ? '' : 'HTTP ' + response.status
    }
  } catch {
    return failure('回传失败，请检查目标地址、请求头、网络和跨域权限')
  }
}

async function notify(done, workspace) {
  const canvas = new OffscreenCanvas(96, 96)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = done ? '#007867' : '#c44712'
  ctx.fillRect(0, 0, 96, 96)
  ctx.fillStyle = 'white'
  ctx.font = 'bold 68px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(done ? '✓' : '!', 48, 72)
  const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())
  return chrome.notifications.create({
    type: 'basic', iconUrl: 'data:image/png;base64,' + btoa(String.fromCharCode(...bytes)),
    title: workspace ? '光合作品采集' : '光合批量发布助手',
    message: workspace ? '采集已暂停，请手动完成登录或滑块验证'
      : done ? '所有批次已完成' : '队列已暂停，请在光合页面手动完成滑块验证'
  })
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return
  if (message.type === MSG.BRIDGE_STATUS) {
    getBridgeStatus().then(reply, () => reply(null))
    return true
  }
  if (message.type === MSG.BRIDGE_TOGGLE) {
    setBridgeConfig({ enabled: Boolean(message.enabled) }).then(reply, () => reply(null))
    return true
  }
  if (sender.tab?.id == null) return
  const shell = sender.frameId === 0 && sender.origin === CREATOR
  const editor = sender.frameId > 0 && sender.origin === 'https://huodong.taobao.com'
  let work
  if (shell && message.type === MSG.WORK_SYNC_POST) {
    work = postWorks(message)
  } else if (shell && message.type === MSG.BRIDGE_REPORT) {
    work = handleBridgeReport(message).then(async () => {
      if (message.event === 'READY_NEXT') await dispatchNextBatch()
      return { ok: true }
    })
  } else if (shell && message.type === MSG.NOTIFY) {
    work = notify(message.done, message.workspace)
  } else if (shell && message.type === MSG.START) {
    work = chrome.tabs.sendMessage(sender.tab.id, message)
  } else if (editor && Object.values(MSG).includes(message.type) &&
             ![MSG.START, MSG.NOTIFY, MSG.WORK_SYNC_POST, MSG.BRIDGE_REPORT].includes(message.type)) {
    work = chrome.tabs.sendMessage(sender.tab.id, message, { frameId: 0 })
  } else return
  work.then(reply, () => reply(null))
  return true
})
