import { MSG, SEL } from '../shared/constants.js'
import { dedupeBatchTitles } from '../shared/title-dedup.js'
import { injectFilesToInput, sleep, waitForSelector } from './dom-helpers.js'

export async function fetchBridgeFiles(bridgeUrl, jobId, batch) {
  const files = []
  for (let i = 0; i < batch.files.length; i++) {
    const meta = batch.files[i]
    const q = new URLSearchParams({ jobId, batchKey: batch.key, index: String(i) })
    const res = await fetch(bridgeUrl + '/bridge/file?' + q)
    if (!res.ok) throw new Error('拉取本地视频失败：' + meta.fileName)
    files.push(new File([await res.blob()], meta.fileName, { type: meta.mimeType }))
  }
  return files
}

export async function injectAndConnect({ files, id, folderName, config, gate, onWaiting }) {
  const plan = dedupeBatchTitles(files.map(f => f.name))
  const renamed = files.map((file, i) =>
    new File([file], plan[i].uploadFileName, { type: file.type, lastModified: file.lastModified }))
  void chrome.storage.local.get('titleMappings').then(({ titleMappings = [] }) => {
    const stamped = plan.map(p => ({
      cleanTitle: p.cleanTitle, originalFileName: p.originalFileName,
      folderName, uploadedAt: new Date().toISOString()
    }))
    return chrome.storage.local.set({ titleMappings: [...titleMappings, ...stamped].slice(-1000) })
  }).catch(() => {})
  const input = await waitForSelector(SEL.upload, gate)
  await gate()
  injectFilesToInput(input, renamed)
  onWaiting()
  await waitForSelector(SEL.frame, gate, document, 120000)
  const job = { type: MSG.START, id, folderName, names: renamed.map(f => f.name), config }
  for (let i = 0; i < 120; i++) {
    await gate()
    if ((await chrome.runtime.sendMessage(job))?.accepted) return Date.now()
    await sleep(500)
  }
  throw new Error('未连接到编辑器')
}
