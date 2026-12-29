;(() => {
  if (window === top || !location.pathname.startsWith('/wow/z/guang/gg_publish/')) return
  const INTEREST = /upload\.api|mtop\..*(?:publish|video|content|media|upload|batch)/i

  function parsePayload(text) {
    const trimmed = String(text ?? '').trim()
    if (!trimmed) return null
    const jsonText = trimmed.startsWith('{') || trimmed.startsWith('[')
      ? trimmed
      : trimmed.replace(/^[^(]+\(([\s\S]*)\)\s*;?$/, '$1')
    try { return JSON.parse(jsonText) } catch { return null }
  }

  function emit(url, rawText) {
    if (!INTEREST.test(String(url))) return
    const parsed = parsePayload(rawText)
    if (!parsed) return
    window.postMessage({ source: 'gh-publish-observer', url: String(url), data: parsed }, location.origin)
  }

  const origFetch = window.fetch
  if (typeof origFetch === 'function') {
    window.fetch = function (...args) {
      const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || ''
      return origFetch.apply(this, args).then(res => {
        if (INTEREST.test(url)) res.clone().text().then(text => emit(url, text)).catch(() => {})
        return res
      })
    }
  }

  const origOpen = XMLHttpRequest.prototype.open
  const origSend = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__ghUrl = String(url || '')
    return origOpen.call(this, method, url, ...rest)
  }
  XMLHttpRequest.prototype.send = function (...args) {
    if (INTEREST.test(this.__ghUrl || '')) {
      this.addEventListener('load', () => {
        try { emit(this.__ghUrl, this.responseText) } catch {}
      }, { once: true })
    }
    return origSend.apply(this, args)
  }
})()
