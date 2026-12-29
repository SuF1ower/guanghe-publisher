import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseManifest } from '../bridge/csv-manifest.mjs'
import { scanLocalBatches } from '../bridge/batch-scanner.mjs'

test('旧表、BOM、转义及跨行字段', () => {
  const [row] = parseManifest('\uFEFF文件名,淘宝商品ID,短标题,创作者声明\r\na.mp4,001,"a,""b""","x\ny"')
  assert.equal(row.candidateId, '')
  assert.equal(row.taobaoItemId, '001')
  assert.equal(row.shortTitle, 'a,"b"')
  assert.equal(row.claim, 'x\ny')
})

test('动态第四商品，同名视频按相对路径关联', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'gh-csv-'))
  t.after(() => rm(root, { recursive: true }))
  const lines = ['成片ID,相对路径,淘宝商品ID,短标题,创作者声明']
  for (const n of [1, 2, 3, 4]) {
    await mkdir(path.join(root, '商品' + n))
    await writeFile(path.join(root, '商品' + n, 'a.mp4'), 'test')
    lines.push(`C${n},商品${n}/a.mp4,00${n},标题${n},声明`)
  }
  await writeFile(path.join(root, '00_光合发布总对照表.csv'), lines.join('\r\n'))
  const { batches } = await scanLocalBatches(root)
  assert.equal(batches.length, 4)
  const [file] = batches.find(b => b.folderName === '商品4').files
  assert.deepEqual([file.candidateId, file.taobaoItemId, file.shortTitle, file.claim], ['C4', '004', '标题4', '声明'])
})

test('兼容 ManonGuangHe 真实导出表头（成片ID、商品名称、ZIP内路径、短标题(30字内)）', () => {
  const [row] = parseManifest('\uFEFF成片ID,商品名称,序号,ZIP内路径,短标题(30字内),种草正文,话题标签,淘宝商品ID,创作者声明,时长(秒)\r\n"274","洗衣机清洁剂","01","洗衣机清洁剂/01_真实测评.mp4","真实测评","正文","#滴露","650588012753","内容无需标注","46.96"')
  assert.deepEqual(row, {
    folder: '洗衣机清洁剂', name: '01_真实测评.mp4', candidateId: '274',
    taobaoItemId: '650588012753', shortTitle: '真实测评', claim: '内容无需标注'
  })
})
