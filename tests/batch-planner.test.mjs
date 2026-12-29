import test from 'node:test'
import assert from 'node:assert/strict'
import { planBatches } from '../extension/src/shared/batch-planner.js'

function entry(folderName, fileName) {
  return { folderName, fileName, relativePath: folderName + '/' + fileName, file: {} }
}

test('分商品自然排序，保留文件对象，输入顺序不影响续跑 key', () => {
  const a = entry('商品2', '2.mp4')
  const list = [entry('商品10', '1.mov'), entry('商品2', '10.MP4'), a]
  const result = planBatches(list)
  assert.deepEqual(result.map(x => x.folderName), ['商品2', '商品10'])
  assert.equal(result[0].entries[0].file, a.file)
  assert.deepEqual(result, planBatches(list.reverse()))
})

test('3 × 30，超限单独切分，批次唯一', () => {
  const list = ['A','B','C'].flatMap(f =>
    Array.from({length:30}, (_, i) => entry(f, i + '.mkv')))
  assert.equal(planBatches(list).length, 3)
  const batches = planBatches([...list, entry('B', '30.mp4')])
  assert.deepEqual(batches.map(b => b.entries.length), [30,30,1,30])
  assert.equal(new Set(batches.map(b => b.key)).size, 4)
})

test('扩展名白名单、自定义上限及非法值', () => {
  const list = 'mp4 MOV mkv avi wmv flv m4v webm txt mp4.exe'.split(' ').map(x => entry('f', 'a.' + x))
  assert.deepEqual(planBatches(list, 3).map(b => b.entries.length), [3,3,2])
  for (const n of [0,-1,1.2,101,Infinity,NaN]) assert.throws(() => planBatches([], n), RangeError)
  assert.deepEqual(planBatches([]), [])
})

test('单批允许 1 至 100 条，默认仍为 30 条', () => {
  const list = Array.from({ length: 101 }, (_, i) => entry('商品', i + '.mp4'))
  const sizes = size => planBatches(list, size).map(batch => batch.entries.length)
  assert.deepEqual(sizes(), [30, 30, 30, 11])
  assert.equal(sizes(1).length, 101)
  assert.deepEqual(sizes(31), [31, 31, 31, 8])
  assert.deepEqual(sizes(100), [100, 1])
})
