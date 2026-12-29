import { readdir } from 'node:fs/promises'
import { loadManifest } from './csv-manifest.mjs'
import path from 'node:path'
import { pickDateSubdir } from '../extension/src/shared/date-matcher.js'
import { planBatches } from '../extension/src/shared/batch-planner.js'

const MIME = {
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo', '.webm': 'video/webm', '.m4v': 'video/x-m4v'
}

async function walk(dir, rootName, prefix = '', out = []) {
  const items = await readdir(dir, { withFileTypes: true })
  for (const item of items) {
    const fullPath = path.join(dir, item.name)
    const rel = prefix ? `${prefix}/${item.name}` : item.name
    if (item.isDirectory()) {
      await walk(fullPath, rootName, rel, out)
    } else if (item.isFile()) {
      const slash = rel.indexOf('/')
      const folderName = slash < 0 ? rootName : rel.slice(0, slash)
      const ext = path.extname(item.name).toLowerCase()
      out.push({
        folderName, fileName: item.name, relativePath: rel,
        file: { fullPath, mimeType: MIME[ext] || 'application/octet-stream' }
      })
    }
  }
  return out
}

export async function scanLocalBatches(rootDir, { date = '', maxBatchSize = 30 } = {}) {
  const resolvedRoot = path.resolve(rootDir)
  let targetDir = resolvedRoot
  let matchedDateDir = null
  const dateQuery = String(date ?? '').trim()
  if (dateQuery) {
    const top = await readdir(resolvedRoot, { withFileTypes: true })
    const subdirs = top.filter(d => d.isDirectory()).map(d => d.name)
    matchedDateDir = pickDateSubdir(subdirs, dateQuery)
    if (!matchedDateDir) throw new Error(`未找到匹配日期「${dateQuery}」的文件夹`)
    targetDir = path.join(resolvedRoot, matchedDateDir)
  }
  const raw = await walk(targetDir, path.basename(targetDir))
  const planned = planBatches(raw, maxBatchSize)
  if (!planned.length) throw new Error('目标目录下未发现可用视频文件')
  const lookup = await loadManifest(targetDir)
  const counts = new Map()
  for (const item of raw) counts.set(item.fileName, (counts.get(item.fileName) || 0) + 1)
  const batches = planned.map(batch => ({
    key: batch.key, folderName: batch.folderName, part: batch.part,
    files: batch.entries.map(item => ({
      ...lookup(batch.folderName, item.fileName, counts.get(item.fileName) === 1),
      fileName: item.fileName, relativePath: item.relativePath,
      fullPath: item.file.fullPath, mimeType: item.file.mimeType
    }))
  }))
  return { rootDir: resolvedRoot, matchedDateDir, batches }
}
