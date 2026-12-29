import { pickDateSubdir } from './date-matcher.js'

function entry(rootName, relativePath, file) {
  const slash = relativePath.indexOf('/')
  const folderName = slash < 0 ? rootName : relativePath.slice(0, slash)
  return { folderName, fileName: file.name, relativePath, file }
}

export async function scan(root) {
  const result = []
  async function visit(handle, prefix) {
    for await (const child of handle.values()) {
      const path = prefix + child.name
      if (child.kind === 'directory') await visit(child, path + '/')
      else result.push(entry(root.name, path, await child.getFile()))
    }
  }
  await visit(root, '')
  return result
}

export function entriesFromFiles(files, rootName) {
  return Array.from(files, file =>
    entry(rootName, file.webkitRelativePath.slice(rootName.length + 1), file))
}

export function filterEntriesByDate(entries, dateQuery) {
  const query = String(dateQuery ?? '').trim()
  if (!query) return { matchedDir: null, entries }
  const topDirs = [...new Set(entries
    .filter(item => item.relativePath.includes('/'))
    .map(item => item.relativePath.split('/')[0]))]
  const matchedDir = pickDateSubdir(topDirs, query)
  if (!matchedDir) return { matchedDir: null, entries: [] }
  const prefix = matchedDir + '/'
  const filtered = entries
    .filter(item => item.relativePath.startsWith(prefix))
    .map(item => entry(matchedDir, item.relativePath.slice(prefix.length), item.file))
  return { matchedDir, entries: filtered }
}
