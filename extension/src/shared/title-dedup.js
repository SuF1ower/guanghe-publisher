const PUNCT = ['！', '～', '。', '…', '!!', '～！', '！！', '～～', '。。', '！～']

export function stripLeadingIndex(fileName) {
  const stem = String(fileName ?? '').replace(/\.[^.]+$/, '').trim()
  const cleaned = stem.replace(/^\d{1,4}[\s_.\-、]+/, '').trim()
  return cleaned || stem
}

export function dedupeBatchTitles(fileNames) {
  const used = new Set()
  return fileNames.map(originalFileName => {
    const ext = originalFileName.match(/\.[^.]+$/)?.[0] || '.mp4'
    const base = stripLeadingIndex(originalFileName)
    let cleanTitle = base
    if (used.has(cleanTitle)) {
      let picked = ''
      for (const suffix of PUNCT) {
        const candidate = base + suffix
        if (!used.has(candidate)) { picked = candidate; break }
      }
      if (!picked) {
        let n = 1
        while (used.has(base + n)) n++
        picked = base + n
      }
      cleanTitle = picked
    }
    used.add(cleanTitle)
    return { originalFileName, cleanTitle, uploadFileName: cleanTitle + ext }
  })
}
