import { DEFAULTS } from './constants.js'

export const MAX_BATCH_SIZE = 100
export const validBatchSize = size => Number.isInteger(size) && size >= 1 && size <= MAX_BATCH_SIZE

const video = /\.(mp4|mov|mkv|avi|wmv|flv|m4v|webm)$/i
const natural = new Intl.Collator('zh-CN', { numeric: true })
const compare = (a, b) => natural.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0)

export function planBatches(entries, maxBatchSize = DEFAULTS.maxBatchSize) {
  if (!validBatchSize(maxBatchSize)) {
    throw new RangeError(`单批数量须为 1 至 ${MAX_BATCH_SIZE} 的整数`)
  }
  const groups = new Map()
  for (const entry of entries) {
    const { folderName, fileName } = entry
    if (!folderName || !video.test(fileName)) continue
    if (!groups.has(folderName)) groups.set(folderName, [])
    groups.get(folderName).push(entry)
  }

  const batches = []
  for (const folderName of [...groups.keys()].sort(compare)) {
    const items = groups.get(folderName).sort((a, b) =>
      compare(a.fileName, b.fileName) || compare(a.relativePath, b.relativePath))
    for (let i = 0; i < items.length; i += maxBatchSize) {
      const entries = items.slice(i, i + maxBatchSize)
      const key = JSON.stringify([folderName, entries.map(e =>
        [e.relativePath, e.file?.size, e.file?.lastModified])])
      batches.push({ key, folderName, part: 1 + i / maxBatchSize, entries })
    }
  }
  return batches
}
