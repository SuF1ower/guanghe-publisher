import test from 'node:test'
import assert from 'node:assert/strict'
import { scan, entriesFromFiles } from '../extension/src/shared/directory-entries.js'
import { planBatches } from '../extension/src/shared/batch-planner.js'

function directory(name, ...children) {
  return { name, kind: 'directory', values: () => children.values() }
}

function handle(file) {
  return { name: file.name, kind: 'file', getFile: async () => file }
}

test('直接选择单个商品目录，两种入口都用根目录名且排除非视频', async () => {
  const video = { name: '1.mp4', webkitRelativePath: '商品/1.mp4' }
  const files = [video, { name: '说明.txt', webkitRelativePath: '商品/说明.txt' }]
  const root = directory('商品', ...files.map(handle))
  const scanned = await scan(root)
  assert.deepEqual(scanned, entriesFromFiles(files, root.name))
  const batches = planBatches(scanned)
  assert.equal(batches.length, 1)
  assert.equal(batches[0].folderName, '商品')
  assert.deepEqual(batches[0].entries, [
    { folderName: '商品', fileName: '1.mp4', relativePath: '1.mp4', file: video }
  ])
})

test('混合目录保留根视频，嵌套视频归入一级子目录，续跑 key 一致', async () => {
  const a = { name: '1.mp4', webkitRelativePath: 'A/1.mp4' }
  const b = { name: '2.mov', webkitRelativePath: 'A/B/素材/2.mov' }
  const root = directory('A', handle(a), directory('B', directory('素材', handle(b))))
  const batches = planBatches(await scan(root))
  assert.deepEqual(batches, planBatches(entriesFromFiles([b, a], root.name)))
  assert.deepEqual(batches.map(batch => [batch.folderName, batch.entries[0].relativePath]),
    [['A', '1.mp4'], ['B', 'B/素材/2.mov']])
})
