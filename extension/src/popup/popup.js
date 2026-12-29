import { CREATOR, WORKSPACE, BATCH, MSG, isWorkspace } from '../shared/constants.js'

const [active] = await chrome.tabs.query({ active: true, currentWindow: true })
const url = new URL(active?.url || 'about:blank')
const creator = url.origin === CREATOR
const batch = creator && url.pathname.replace(/\/$/, '') === BATCH
const works = creator && isWorkspace(url.pathname)
const label = batch ? '批量发布页' : works ? '作品管理页' : creator ? '光合其他页面' : '非光合页面'
document.querySelector('strong').textContent = '当前页面 · ' + label
document.querySelector('p').textContent = batch ? '在右下角选择视频目录，检查批次后开始发布。'
  : works ? '在右下角采集作品，核对条数后导出 JSON。'
  : '选择下方入口并登录光合，在页面右下角使用助手。'

async function openPage(path) {
  const tabs = await chrome.tabs.query({ currentWindow: true, url: CREATOR + '/*' })
  const existing = tabs.find(tab => new URL(tab.url).pathname.replace(/\/$/, '') === path)
  if (existing) await chrome.tabs.update(existing.id, { active: true })
  else await chrome.tabs.create({ url: CREATOR + path })
  window.close()
}

document.querySelector('#batch').onclick = () => openPage(BATCH)
document.querySelector('#works').onclick = () => openPage(WORKSPACE)

const toggle = document.querySelector('#bridge')
const statusEl = document.querySelector('#bridge-status')
const renderBridge = state => {
  if (!state) return
  toggle.checked = Boolean(state.enabled)
  statusEl.textContent = !state.enabled ? '本地指令桥：未启用'
    : state.connected ? '本地指令桥：已连接 (' + state.url + ')'
    : '本地指令桥：等待连接 (' + state.url + ')'
}
chrome.runtime.sendMessage({ type: MSG.BRIDGE_STATUS }).then(renderBridge).catch(() => {})
toggle.onchange = () => chrome.runtime.sendMessage({
  type: MSG.BRIDGE_TOGGLE, enabled: toggle.checked
}).then(renderBridge).catch(() => {})
