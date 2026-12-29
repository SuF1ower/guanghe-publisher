// MAIN world. Only expose normalized fields for the requested work, never request headers.
;(() => {
  const cache = new Map()
  const onPage = () => /\/workspace\/tb\/?$/.test(location.pathname)
  const text = value => typeof value === 'string' ? value.trim().slice(0, 2000) : ''
  function capture(data) {
    const stack = [data]
    let budget = 20000
    while (stack.length && budget-- > 0) {
      const row = stack.pop()
      if (!row || typeof row !== 'object') continue
      for (const child of Object.values(row)) if (child && typeof child === 'object') stack.push(child)
      const id = String(row.workId ?? row.contentId ?? row.feedId ?? '')
      if (!/^\d+$/.test(id)) continue
      const auditStatus = text(row.auditStatusName || row.auditStatus || row.audit?.status)
      const rejectReason = text(row.rejectReason || row.auditReason || row.audit?.rejectReason)
      const stats = row.metrics || row.statistics || row
      const item = {}
      for (const [key, value] of Object.entries({
        views: stats.views ?? stats.playCount ?? stats.viewCount,
        likes: stats.likes ?? stats.likeCount, favorites: stats.favorites ?? stats.favoriteCount,
        comments: stats.comments ?? stats.commentCount
      })) {
        if (/^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value))) item[key] = Number(value)
      }
      if (!auditStatus && !rejectReason && !Object.keys(item).length) continue
      const title = text(row.title || row.contentTitle)
      cache.delete(id)
      cache.set(id, { ...item, title, auditStatus, rejectReason, at: Date.now() })
      if (cache.size > 2000) cache.delete(cache.keys().next().value)
    }
  }

  document.addEventListener('gh:work-query', event => {
    if (!onPage()) return
    const hit = cache.get(event.detail)
    if (hit && Date.now() - hit.at < 300000) {
      document.dispatchEvent(new CustomEvent('gh:work-result', {
        detail: JSON.stringify({ ...hit, workId: event.detail })
      }))
    }
  })

  const original = window.fetch
  window.fetch = async function (...args) {
    const response = await original.apply(this, args)
    try {
      if (onPage() && /json|text\/plain/i.test(response.headers.get('content-type'))) {
        void response.clone().json().then(capture).catch(() => {})
      }
    } catch {}
    return response
  }
  const send = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      if (!onPage()) return
      try {
        if (this.responseType === 'json') capture(this.response)
        else if (!this.responseType || this.responseType === 'text') capture(JSON.parse(this.responseText))
      } catch {}
    }, { once: true })
    return send.apply(this, args)
  }
})()
