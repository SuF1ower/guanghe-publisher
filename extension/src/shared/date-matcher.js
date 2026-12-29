const SEP = /[-_./\s年月日]/g

export function formatToday(now = new Date()) {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function dateTokens(query) {
  const raw = String(query ?? '').trim()
  if (!raw) return []
  const digits = raw.replace(/\D/g, '')
  const tokens = new Set([raw.toLowerCase()])
  if (digits.length === 8) {
    const y = digits.slice(0, 4), m = digits.slice(4, 6), d = digits.slice(6, 8)
    for (const sep of ['-', '_', '.', '/', '']) tokens.add(`${y}${sep}${m}${sep}${d}`)
    tokens.add(`${y}年${m}月${d}日`)
    tokens.add(`${y}年${Number(m)}月${Number(d)}日`)
    for (const sep of ['-', '_', '.', '']) tokens.add(`${m}${sep}${d}`)
    tokens.add(`${Number(m)}月${Number(d)}日`)
  } else if (digits.length === 4) {
    const m = digits.slice(0, 2), d = digits.slice(2, 4)
    for (const sep of ['-', '_', '.', '']) tokens.add(`${m}${sep}${d}`)
    tokens.add(`${Number(m)}月${Number(d)}日`)
  }
  return [...tokens].sort((a, b) => b.length - a.length)
}

export function pickDateSubdir(dirNames, query) {
  const tokens = dateTokens(query)
  if (!tokens.length) return null
  const list = [...dirNames].filter(Boolean)
  for (const token of tokens) {
    const exact = list.find(name => name.toLowerCase() === token)
    if (exact) return exact
  }
  for (const token of tokens) {
    const partial = list.find(name => name.toLowerCase().includes(token))
    if (partial) return partial
  }
  const compact = String(query ?? '').replace(SEP, '').toLowerCase()
  if (!compact) return null
  return list.find(name => name.replace(SEP, '').toLowerCase().includes(compact)) ?? null
}
