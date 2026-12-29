import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseWorksInfo, parseMetrics, cleanRejectReason, mergeWorks, buildSyncPayload,
  extractIdsFromResponse, attachPublishMappings
} from '../extension/src/shared/works-parser.js'

test('作品 ID 保留字符串精度，兼容中英文冒号和不完整信息', () => {
  assert.deepEqual(parseWorksInfo('ID:4483031906383984 | 2026-12-28 15:26:25'), {
    workId: '4483031906383984', publishTime: '2026-12-28 15:26:25'
  })
  assert.equal(parseWorksInfo('ID： 9007199254740993').workId, '9007199254740993')
  assert.deepEqual(parseWorksInfo(null), { workId: '', publishTime: '' })
})

test('按图标识别互动数，支持万、纯数字、千分位和缺失值', () => {
  assert.deepEqual(parseMetrics([
    { icon: '#iconlike', text: '32' }, { icon: '#iconattention', text: '1.2万' },
    { icon: '#iconmessage', text: '9' }, { icon: '#iconfavor', text: '1,234' }
  ]), { views: 12000, likes: 32, favorites: 1234, comments: 9 })
  assert.deepEqual(parseMetrics([{ icon: '#iconlike', text: '--' }, { icon: '?', text: '1' }]),
    { views: 0, likes: 0, favorites: 0, comments: 0 })
})

test('清理原因空白和末尾规则/说明链接，保留正文', () => {
  assert.equal(cleanRejectReason('  标题\n  不符， 点此查看详细规则 '), '标题 不符')
  assert.equal(cleanRejectReason('您发布的内容与商品无关。 点此查看详细说明'), '您发布的内容与商品无关')
  assert.equal(cleanRejectReason('查看规则后修改'), '查看规则后修改')
  assert.equal(cleanRejectReason(undefined), '')
})

test('从上传/发布接口响应中提取 fileId/workId 并回填到作品列表', () => {
  const found = extractIdsFromResponse({
    data: { items: [{ contentId: '1907187109988088', fileId: 'f_abc123', fileName: 'COQ10_01.mp4' }] }
  })
  assert.deepEqual(found, [{ workId: '1907187109988088', fileId: 'f_abc123', fileName: 'COQ10_01.mp4' }])
  const enriched = attachPublishMappings(
    [{ workId: '1907187109988088', title: '共享标题' }],
    [{ workId: '1907187109988088', fileId: 'f_abc123', fileName: 'COQ10_01.mp4', folderName: '辅酶Q10' }]
  )
  assert.equal(enriched[0].sourceFileName, 'COQ10_01.mp4')
  assert.equal(enriched[0].sourceFolderName, '辅酶Q10')
  assert.equal(enriched[0].fileId, 'f_abc123')
})

test('同 ID 更新字段且保序，忽略无 ID 行，不修改原记录', () => {
  const first = { workId: '1', title: '甲', likes: 1 }
  assert.deepEqual(mergeWorks([first], [{ workId: '2' }, {}, { workId: '1', likes: 3 }]),
    [{ ...first, likes: 3 }, { workId: '2' }])
  assert.equal(first.likes, 1)
})

test('负载可 JSON 往返，计数取实际记录数', () => {
  const items = [{ workId: '1', views: 12000 }]
  const payload = buildSyncPayload(items, { scope: 'all', count: 8 })
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), { meta: { scope: 'all', count: 1 }, items })
})
