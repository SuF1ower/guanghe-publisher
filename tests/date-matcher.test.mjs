import test from 'node:test'
import assert from 'node:assert/strict'
import { dateTokens, pickDateSubdir, formatToday } from '../extension/src/shared/date-matcher.js'
import { filterEntriesByDate } from '../extension/src/shared/directory-entries.js'

test('支持多种日期命名格式精确或包含匹配', () => {
  assert.ok(dateTokens('2026-12-28').includes('20261228'))
  assert.equal(pickDateSubdir(['2026-12-27', '2026-12-28', '2026-12-29'], '2026-12-28'), '2026-12-28')
  assert.equal(pickDateSubdir(['1227_素材', '20261228_带货', '其他'], '2026-12-28'), '20261228_带货')
  assert.equal(pickDateSubdir(['12月28日素材', '12月27日素材'], '2026-12-28'), '12月28日素材')
  assert.equal(pickDateSubdir(['商品A', '商品B'], '2026-12-28'), null)
  assert.equal(formatToday(new Date('2026-12-28T09:00:00Z')), '2026-12-28')
})

test('按日期过滤目录并将日期下的子文件夹识别为商品批次', () => {
  const mk = (relativePath, name) => ({
    folderName: relativePath.split('/')[0], fileName: name, relativePath, file: { name }
  })
  const entries = [
    mk('2026-12-27/旧商品/old.mp4', 'old.mp4'),
    mk('2026-12-28/商品A/1.mp4', '1.mp4'),
    mk('2026-12-28/商品B/2.mp4', '2.mp4')
  ]
  const res = filterEntriesByDate(entries, '20261228')
  assert.equal(res.matchedDir, '2026-12-28')
  assert.deepEqual(res.entries.map(e => [e.folderName, e.fileName]), [
    ['商品A', '1.mp4'], ['商品B', '2.mp4']
  ])
  const miss = filterEntriesByDate(entries, '2026-12-30')
  assert.equal(miss.matchedDir, null)
  assert.equal(miss.entries.length, 0)
})
