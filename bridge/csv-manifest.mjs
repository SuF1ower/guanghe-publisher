import { readFile } from 'node:fs/promises'
import path from 'node:path'

export function parseManifest(text) {
  const rows = []
  let row = [], value = '', quoted = false
  const source = text.replace(/^\uFEFF/, '') + '\n'
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (c === '"') {
      if (quoted && source[i + 1] === '"') { value += '"'; i++ }
      else quoted = !quoted
    } else if (!quoted && (c === ',' || c === '\n')) {
      row.push(value.trim())
      value = ''
      if (c === '\n') {
        if (row.some(Boolean)) rows.push(row)
        row = []
      }
    } else value += c
  }
  if (quoted) throw new Error('CSV 引号未闭合')
  const headers = rows.shift() || []
  return rows.map(fields => {
    const get = (...names) => names.map(name => fields[headers.indexOf(name)]).find(Boolean) || ''
    const relative = get('ZIP内路径', '相对路径', '视频相对路径', '文件相对路径', '文件路径', '视频路径', '文件名', '视频文件名', '成片文件名', '发布文件名', '视频名称', '成片名称', '原文件名', '原始文件名')
      .replaceAll('\\', '/')
    return {
      folder: get('商品名称', '商品文件夹', '文件夹', '文件夹名', '商品目录', '商品文件夹名', '商品文件夹名称', '商品文件夹路径') || relative.split('/').at(-2) || '',
      name: relative.split('/').at(-1),
      candidateId: get('成片ID'), taobaoItemId: get('淘宝商品ID', '商品ID'),
      shortTitle: get('短标题(30字内)', '短标题'), claim: get('创作者声明')
    }
  })
}

export async function loadManifest(dir) {
  const csv = path.join(dir, '00_光合发布总对照表.csv')
  const source = await readFile(csv, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
    return ''
  })
  const rows = parseManifest(source)
  return (folderName, fileName, uniqueName) => {
    const stem = path.parse(fileName).name
    const hits = rows.filter(r => (!r.folder || r.folder === folderName) &&
      (r.name ? r.name === fileName || r.name === stem :
        (r.candidateId && (stem === r.candidateId || stem.split(/[\s_【】\[\]]+/).includes(r.candidateId))) || r.shortTitle === stem))
    const exact = hits.filter(r => r.folder === folderName)
    const matches = exact.length ? exact : uniqueName ? hits : []
    if (matches.length !== 1) return {}
    const { candidateId, taobaoItemId, shortTitle, claim } = matches[0]
    return { candidateId, taobaoItemId, shortTitle, claim }
  }
}
