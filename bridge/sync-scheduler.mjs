import { randomUUID } from 'node:crypto'

export function createScheduler(enqueue, replay, {
  firstDelayMs = 1800000, followupMs = 3600000, maxRetries = 6,
  retryMs = 60000, dailyTime = '09:00', pullTime = '', onPull = null
} = {}) {
  const timers = new Set()
  const active = new Map()
  function later(ms, action) {
    const timer = setTimeout(() => {
      timers.delete(timer)
      action()
    }, ms)
    timers.add(timer)
    timer.unref()
  }
  function schedule(sinceTime, attempt = 0) {
    later(attempt ? followupMs : firstDelayMs, () => {
      const id = randomUUID()
      active.set(id, { sinceTime, attempt })
      enqueue({ id, type: 'COLLECT_WORKS', scope: 'all', sinceTime })
    })
  }
  function collected(id, items) {
    const run = active.get(id)
    if (!run) return
    active.delete(id)
    if (run.attempt < maxRetries && items.some(item => /审核中|待审核|审核进行中/.test(item.auditStatus))) {
      schedule(run.sinceTime, run.attempt + 1)
    }
  }
  function scheduleAt(hhmm, action) {
    if (!hhmm) return
    const now = new Date()
    const target = new Date(now)
    const [h, m] = hhmm.split(':').map(Number)
    target.setHours(h, m, 0, 0)
    if (target <= now) target.setDate(target.getDate() + 1)
    later(target - now, () => {
      action()
      scheduleAt(hhmm, action)
    })
  }
  function daily() {
    scheduleAt(dailyTime, () => enqueue({ id: randomUUID(), type: 'COLLECT_WORKS', scope: 'all' }))
  }
  function dailyPull() {
    if (pullTime && typeof onPull === 'function') scheduleAt(pullTime, () => void onPull())
  }
  function retry() {
    if (retryMs > 0) later(retryMs, () => { replay(); retry() })
  }
  function start() {
    if (dailyTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(dailyTime)) throw new Error('dailyTime 需为 HH:mm')
    if (pullTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(pullTime)) throw new Error('pullTime 需为 HH:mm')
    for (const n of [firstDelayMs, followupMs, retryMs, maxRetries]) {
      if (!Number.isSafeInteger(n) || n < 0 || n > 2147483647) throw new Error('排程配置无效')
    }
    daily()
    dailyPull()
    retry()
  }
  function stop() {
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    active.clear()
  }
  return { start, stop, schedule, collected }
}
