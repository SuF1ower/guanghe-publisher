import test from 'node:test'
import assert from 'node:assert/strict'
import { QueueState } from '../extension/src/shared/state-machine.js'
import { detectCaptchaChallenge } from '../extension/src/content/dom-helpers.js'
import { APPLY_ALL_TARGET_STATES as targets } from '../extension/src/shared/constants.js'

test('多批次流转，重复滑块信号不覆盖恢复点', () => {
  const q = new QueueState()
  assert.equal(q.state, 'IDLE')
  for (let i = 0; i < 2; i++) {
    for (const step of ['UPLOADING','WAITING_UPLOAD','FILLING_FORM','APPLYING_ALL','PUBLISHING','BATCH_DONE']) {
      q.advance(step)
      q.captcha(true)
      q.captcha(true)
      assert.equal(q.state, 'PAUSED_CAPTCHA')
      assert.equal(q.pausedFromState, step)
      assert.throws(() => q.advance('ALL_DONE'))
      q.captcha(false)
      assert.equal(q.state, step)
    }
  }
  q.advance('ALL_DONE')
  assert.equal(q.state, 'ALL_DONE')
})

test('手动暂停独立于滑块，错误后不自动恢复', () => {
  const q = new QueueState()
  assert.throws(() => q.advance('PUBLISHING'))
  q.advance('UPLOADING')
  q.manualPause = true
  q.captcha(true)
  q.captcha(false)
  assert.throws(() => q.advance('WAITING_UPLOAD'))
  q.manualPause = false
  q.advance('WAITING_UPLOAD')
  q.captcha(true)
  q.advance('ERROR')
  q.captcha(false)
  assert.equal(q.state, 'ERROR')
  assert.throws(() => q.advance('IDLE'))
  assert.equal(q.pausedFromState, null)
})

test('应用至全部严格三选四清（保留各自标题描述）', () => {
  assert.deepEqual(targets, { shortTitle:false, title:false, topics:true,
    itemsShops:true, contentSource:true, onlineTime:false, coverUser:false })
})

test('仅可见滑块或可见验证弹窗触发暂停，消失后解除', () => {
  const item = { getClientRects: () => [{}], checkVisibility: () => true }
  const doc = { querySelectorAll: selector => selector.includes('.nc_wrapper') ? [item] : [] }
  assert.equal(detectCaptchaChallenge(doc), true)
  item.checkVisibility = () => false
  assert.equal(detectCaptchaChallenge(doc), false)
  doc.querySelectorAll = selector => selector.includes('[role="dialog"]') ? [item] : []
  item.checkVisibility = () => true
  for (const text of ['请拖动下方滑块还原拼图', '滑动左侧滑块完成上方拼图']) {
    item.innerText = text
    assert.equal(detectCaptchaChallenge(doc), true)
  }
  item.getClientRects = () => []
  assert.equal(detectCaptchaChallenge(doc), false)
})
