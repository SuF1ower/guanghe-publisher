import { detectCaptchaChallenge, safeClick, sleep, visible, waitUntil } from './dom-helpers.js'
import { parseWorksInfo, parseMetrics, cleanRejectReason, mergeWorks } from '../shared/works-parser.js'

const rows = () => [...document.querySelectorAll('._workTable .next-table-body tbody tr.next-table-row')]
const read = (root, selector) => root.querySelector(selector)?.textContent.trim() ?? ''
const info = row => parseWorksInfo(read(row, '.gg-multi-worksInfo'))
const page = () => Number(read(document, '.next-pagination-item.next-current')) || 0
const next = () => document.querySelector('.next-pagination-item.next-next')
const previous = () => document.querySelector('.next-pagination-item.next-prev')
const disabled = el => el?.matches('[disabled], [aria-disabled="true"], .next-disabled')
const balloons = () => [...document.querySelectorAll('.next-balloon, [role="tooltip"]')].filter(visible)

function total() {
  const label = read(document, '.next-pagination-total') || read(document, '[class*="SearchInput_num__"]')
  const count = label.replace(/[,\s]/g, '').match(/共(\d+)(?:条|个)/)
  return count ? Number(count[1]) : null
}

function blocked() {
  return detectCaptchaChallenge(document) ||
    [...document.querySelectorAll('iframe[src*="login.taobao.com"], #login-box, [role="dialog"], .next-dialog')]
      .some(el => visible(el) && (el.matches('iframe, #login-box') || /请.*登录|扫码登录|密码登录/.test(el.innerText)))
}

function extract(row) {
  const content = row.querySelector('td[data-next-table-col="0"]')
  const audit = row.querySelector('td[data-next-table-col="1"]')
  if (!content || !audit) throw new Error('作品列或审核列未加载，请检查表格')
  const entries = [...content.querySelectorAll('.gg-multi-quantityClass > span')].map(span => {
    const use = span.querySelector('use')
    return {
      icon: use?.getAttribute('xlink:href') || use?.getAttribute('href'),
      text: read(span, '.messageNumber')
    }
  })
  return {
    ...info(content), title: read(content, '[class*="ContentTitle_title__"]'),
    coverUrl: content.querySelector('.gg-multi-cPicContent img')?.src ?? '',
    duration: read(content, '.gg-multi-maskmidArrow'), ...parseMetrics(entries),
    auditStatus: read(audit, '.examine span'), rejectReason: ''
  }
}

function cached(workId) {
  let result
  const receive = event => {
    try {
      const item = JSON.parse(event.detail)
      if (item.workId === workId) result = item
    } catch {}
  }
  document.addEventListener('gh:work-result', receive)
  try { document.dispatchEvent(new CustomEvent('gh:work-query', { detail: workId })) }
  finally { document.removeEventListener('gh:work-result', receive) }
  return result
}

export async function completeWork(item, trigger, gate, warn) {
  const hit = cached(item.workId)
  if (hit) {
    for (const key of ['views', 'likes', 'favorites', 'comments']) {
      if (Number.isSafeInteger(hit[key]) && hit[key] >= 0) item[key] = hit[key]
    }
    if (!item.title && typeof hit.title === 'string') item.title = hit.title
    if (!item.auditStatus && typeof hit.auditStatus === 'string') item.auditStatus = hit.auditStatus
    if (typeof hit.rejectReason === 'string' && !/^(?:已通过|审核通过|公域通过)$/.test(item.auditStatus)) {
      item.rejectReason = cleanRejectReason(hit.rejectReason)
    }
  }
  if (!trigger || item.rejectReason) return
  for (let i = 0; i < 2; i++) {
    await gate()
    item.rejectReason = await reasonFor(trigger, gate)
    if (item.rejectReason) return
  }
  warn(item.workId)
}

async function reasonFor(trigger, gate) {
  const fire = type => trigger.dispatchEvent(new MouseEvent(type, {
    bubbles: type === 'mouseover' || type === 'mouseout', view: window
  }))
  const before = new Map(balloons().map(el => [el, el.textContent]))
  try {
    fire('mouseenter')
    fire('mouseover')
    for (let attempt = 0; attempt < 10; attempt++) {
      await sleep(100)
      await gate()
      for (const el of balloons()) {
        if (before.get(el) === el.textContent) continue
        const reason = cleanRejectReason(el.innerText || el.textContent)
        if (reason) return reason
      }
    }
    return ''
  } finally {
    fire('mouseout')
    fire('mouseleave')
    for (let i = 0; i < 4 && balloons().some(el => !before.has(el)); i++) await sleep(50)
  }
}

// A page number can advance before the old table is replaced.
async function ready(gate, oldId, target) {
  let last = ''
  return waitUntil(() => {
    const list = rows()
    const ids = list.map(row => info(row).workId)
    const empty = !list.length && !oldId && total() === 0
    if (!empty && (!ids.length || ids.includes('') || ids[0] === oldId || (target && page() !== target))) {
      last = ''
      return
    }
    const signature = page() + '/' + ids.join(',')
    if (last === signature) return list
    last = signature
  }, gate, '作品列表更新，请检查登录状态及页码', 15000)
}

async function turn(button, list, gate, target) {
  await gate()
  const oldId = info(list[0]).workId
  if (!button || disabled(button)) throw new Error('无法翻页，请检查分页控件')
  safeClick(button)
  return ready(gate, oldId, target)
}

export async function collectWorks(all, { check, pause, progress, warn, sinceTime }) {
  const cutoff = sinceTime == null ? null : new Date(sinceTime).getTime()
  if (cutoff !== null && !Number.isFinite(cutoff)) throw new Error('sinceTime 无效')
  let reached = false
  async function gate() {
    check()
    if (!blocked()) return
    pause(true)
    do {
      await sleep(300)
      check()
    } while (blocked())
    pause(false)
  }

  let list = await ready(gate)
  while (all && list.length && page() > 1) {
    const first = [...document.querySelectorAll('.next-pagination-item')]
      .find(el => el.textContent.trim() === '1')
    list = await turn(first || previous(), list, gate, first ? 1 : page() - 1)
  }
  if (all && !page() && previous() && !disabled(previous())) {
    throw new Error('无法确认起始页，请先返回第 1 页')
  }

  const expected = total()
  const visited = new Set()
  let items = []
  while (list.length) {
    const firstId = info(list[0]).workId
    if (visited.has(firstId)) throw new Error('检测到重复页，已停止')
    visited.add(firstId)
    const batch = []
    const current = page()
    const ids = list.map(row => info(row).workId)
    for (const [index, row] of list.entries()) {
      await gate()
      if (!row.isConnected || page() !== current || info(row).workId !== ids[index]) {
        throw new Error('列表已变化，请重新采集')
      }
      const item = extract(row)
      if (cutoff !== null && Date.parse(item.publishTime.replace(' ', 'T')) < cutoff) {
        reached = true
        continue
      }
      const trigger = row.querySelector('td[data-next-table-col="1"] a .next-icon-question')?.closest('a')
      await completeWork(item, trigger, gate, warn)
      await gate()
      if (!row.isConnected || info(row).workId !== item.workId) throw new Error('作品已变化，请重新采集')
      batch.push(item)
    }
    items = mergeWorks(items, batch)
    progress(items, expected, current || visited.size)
    if (reached || !all || !next() || disabled(next())) break
    list = await turn(next(), list, gate, current ? current + 1 : 0)
  }
  if (all && !reached && expected !== null && items.length !== expected) {
    throw new Error('采集数与页面总数不符，请检查筛选条件及分页')
  }
  return expected
}
