import test from 'node:test'
import assert from 'node:assert/strict'
import { stripLeadingIndex, dedupeBatchTitles } from '../extension/src/shared/title-dedup.js'
import { attachPublishMappings } from '../extension/src/shared/works-parser.js'

test('去除文件名前导平台序号并保留自然标题', () => {
  assert.equal(stripLeadingIndex('01_居家实测洗衣新搭子！.mp4'), '居家实测洗衣新搭子！')
  assert.equal(stripLeadingIndex('12-家里常备滴露.mp4'), '家里常备滴露')
  assert.equal(stripLeadingIndex('纯自然标题.mp4'), '纯自然标题')
})

test('同批次重复标题自动追加标点去重，并支持按标题反查原文件名', () => {
  const plan = dedupeBatchTitles([
    '05_居家实测滴露香氛消毒液.mp4',
    '07_居家实测滴露香氛消毒液.mp4',
    '11_居家实测滴露香氛消毒液.mp4'
  ])
  assert.deepEqual(plan.map(p => p.cleanTitle), [
    '居家实测滴露香氛消毒液',
    '居家实测滴露香氛消毒液！',
    '居家实测滴露香氛消毒液～'
  ])
  assert.equal(plan[1].uploadFileName, '居家实测滴露香氛消毒液！.mp4')

  const enriched = attachPublishMappings(
    [{ workId: '999888777', title: '居家实测滴露香氛消毒液！' }],
    [],
    plan.map(p => ({ cleanTitle: p.cleanTitle, originalFileName: p.originalFileName, folderName: '香氛消毒液' }))
  )
  assert.equal(enriched[0].sourceFileName, '07_居家实测滴露香氛消毒液.mp4')
  assert.equal(enriched[0].sourceFolderName, '香氛消毒液')
})
