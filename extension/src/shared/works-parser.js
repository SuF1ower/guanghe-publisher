export function parseWorksInfo(text) {
  const source = String(text ?? '')
  return {
    workId: source.match(/\bID\s*[:：]\s*(\d+)/i)?.[1] ?? '',
    publishTime: source.match(/\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}/)?.[0].replace(/\s+/, ' ') ?? ''
  }
}

const icons = new Map([
  ['#iconattention', 'views'], ['#iconlike', 'likes'],
  ['#iconfavor', 'favorites'], ['#iconmessage', 'comments']
])

export function parseMetrics(entries) {
  const result = { views: 0, likes: 0, favorites: 0, comments: 0 }
  for (const { icon, text } of entries) {
    const key = icons.get(icon)
    const match = String(text).replace(/[\s,，]/g, '').match(/^(\d+(?:\.\d+)?)(万)?\+?$/)
    if (key && match) result[key] = Math.round(Number(match[1]) * (match[2] ? 10000 : 1))
  }
  return result
}

export function cleanRejectReason(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
    .replace(/[，,；;。.\s]*(?:点此|点击此处|点击)?查看(?:详细)?(?:规则|说明)[。»>]*$/, '').trim()
}

export function extractIdsFromResponse(data, out = []) {
  if (!data || typeof data !== 'object') return out
  if (Array.isArray(data)) {
    for (const item of data) extractIdsFromResponse(item, out)
    return out
  }
  const workId = String(data.contentId ?? data.workId ?? data.feedId ?? '').trim()
  const fileId = String(data.fileId ?? data.videoId ?? data.mediaId ?? '').trim()
  const fileName = String(data.fileName ?? data.name ?? data.title ?? '').trim()
  if (/^\d{8,}$/.test(workId) || fileId) {
    out.push({
      workId: /^\d{8,}$/.test(workId) ? workId : '',
      fileId,
      fileName
    })
  }
  for (const value of Object.values(data)) {
    if (value && typeof value === 'object') extractIdsFromResponse(value, out)
  }
  return out
}

export function attachPublishMappings(items, mappings = [], titleMappings = []) {
  const byWorkId = new Map()
  for (const m of mappings) {
    if (m.workId) byWorkId.set(String(m.workId), m)
  }
  const byTitle = new Map()
  for (const t of titleMappings) {
    if (t.cleanTitle) byTitle.set(t.cleanTitle.trim(), t)
  }
  return items.map(item => {
    const idHit = byWorkId.get(String(item.workId))
    const titleHit = byTitle.get(String(item.title ?? '').trim())
    if (!idHit && !titleHit) return item
    return {
      ...item,
      sourceFileName: idHit?.fileName || titleHit?.originalFileName || '',
      sourceFolderName: idHit?.folderName || titleHit?.folderName || '',
      fileId: idHit?.fileId || ''
    }
  })
}

export function mergeWorks(existing, incoming) {
  const works = new Map()
  for (const item of [...existing, ...incoming]) {
    if (item.workId) works.set(item.workId, { ...works.get(item.workId), ...item })
  }
  return [...works.values()]
}

export function buildSyncPayload(items, meta = {}) {
  return { meta: { ...meta, count: items.length }, items }
}
