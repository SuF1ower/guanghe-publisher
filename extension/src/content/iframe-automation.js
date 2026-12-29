;(async () => {
  if (window === top || !location.pathname.startsWith('/wow/z/guang/gg_publish/gg-batch-video')) return
  const load = path => import(chrome.runtime.getURL('src/' + path + '.js'))
  const { SEL, MSG, DEFAULTS, PRODUCT_MODES, APPLY_ALL_TARGET_STATES } = await load('shared/constants')
  const { STATE } = await load('shared/state-machine')
  const { extractIdsFromResponse } = await load('shared/works-parser')
  const { detectCaptchaChallenge, sleep, safeClick, visible, waitUntil,
    setReactInputValue } = await load('content/dom-helpers')
  const all = (selector, root = document) => [...root.querySelectorAll(selector)]
  const first = (selector, root) => all(selector, root).find(visible)
  const rows = () => all(SEL.row)
  const delay = () => sleep(DEFAULTS.stepMin, DEFAULTS.stepMax)
  let active, activeFolder = ''

  window.addEventListener?.('message', event => {
    if (event.origin !== location.origin || event.data?.source !== 'gh-publish-observer') return
    const records = extractIdsFromResponse(event.data.data)
    if (!records.length || !active) return
    void chrome.runtime.sendMessage({
      type: MSG.PUBLISH_IDS, id: active, folderName: activeFolder, records
    }).catch(() => {})
  })

  chrome.runtime.onMessage.addListener((job, sender, respond) => {
    if (job.type !== MSG.START || sender.id !== chrome.runtime.id) return
    if (active) return respond({ accepted: active === job.id })
    active = job.id
    activeFolder = job.folderName || ''
    respond({ accepted: true })
    run(job).catch(error => chrome.runtime.sendMessage({
      type: MSG.ERROR, id: job.id, error: error.message
    })).finally(() => { active = null; activeFolder = '' })
  })

  async function run({ id, folderName, names, config = {} }) {
    const send = (type, extra) => chrome.runtime.sendMessage({ id, type, ...extra })
    let challenge = false
    function inspect() {
      const found = detectCaptchaChallenge(document)
      if (found !== challenge) {
        challenge = found
        void send(MSG.CAPTCHA, { challenge })
      }
      return found
    }

    async function gate(type = MSG.CHECK, extra) {
      while (true) {
        const result = await send(type, { ...extra, challenge: inspect() })
        if (!result?.active) throw new Error('外层队列已停止')
        if (!result.blocked) {
          if (type !== MSG.CHECK || !inspect()) return
        }
        await sleep(350)
      }
    }

    const wait = (read, label, timeout) => waitUntil(read, gate, label, timeout)
    async function click(read, label) {
      await delay()
      const el = await wait(() => {
        const target = read()
        return visible(target) && !target.disabled && target
      }, label)
      safeClick(el)
    }
    const status = state => gate(MSG.STATUS, { state })
    const dialog = () => first(SEL.dialog)
    const attached = () => first(SEL.attached)
    const match = el => el.textContent.toLowerCase().includes(folderName.toLowerCase())

    async function product() {
      const mode = config.productMode || PRODUCT_MODES.RECOMMEND_FIRST
      const waitMs = config.productWaitMs ?? DEFAULTS.productWaitMs
      const itemId = String(config.taobaoItemId || '').trim()
      const cardSel = SEL.card + ', [class*="item-v2--card"], [class*="product-card"]'
      await wait(() => attached() || first(SEL.card) || first(SEL.trigger), '关联商品', waitMs)
      if (attached()) return
      if (mode === PRODUCT_MODES.RECOMMEND_FIRST && !first(SEL.card)) {
        await sleep(3000)
        try { await wait(() => attached() || first(SEL.card), '等待推荐商品', Math.max(waitMs, 150000)) } catch {}
      }
      await delay()
      await gate()
      if (attached()) return
      const pick = list => mode === PRODUCT_MODES.MATCH_FOLDER
        ? (list.find(el => (itemId && el.textContent.includes(itemId)) || match(el)) || list[0]) : list[0]
      const cards = all(SEL.card).filter(visible)
      if (cards.length && !(mode === PRODUCT_MODES.MATCH_FOLDER && itemId)) {
        safeClick(pick(cards))
      } else {
        safeClick(first(SEL.trigger))
        const modal = await wait(dialog, '商品弹窗')
        if (mode === PRODUCT_MODES.MATCH_FOLDER && itemId) {
          const search = first('input[placeholder*="商品ID"], input[placeholder*="商品关键词"]', modal)
          if (search) {
            setReactInputValue(search, itemId)
            search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
            const icon = search.parentElement?.querySelector('i, button, [class*="search"]')
            if (icon) safeClick(icon)
            await sleep(1500)
          }
        } else if (mode === PRODUCT_MODES.RECOMMEND_FIRST) {
          const tab = all('[role="tab"], .next-tabs-tab, li, button, span', modal)
            .find(el => visible(el) && el.textContent.trim() === '推荐商品')
          if (tab) safeClick(tab)
        }
        const chosen = await wait(() => {
          const list = all(cardSel, modal).filter(visible)
          return list.length ? pick(list) : null
        }, '等待推荐商品加载', waitMs)
        await delay()
        safeClick(chosen.querySelector('input[type="checkbox"], .next-checkbox-wrapper') || chosen)
        await click(() => all('button', modal).find(el => visible(el) && /^确[定认]$/.test(el.innerText.trim())),
          '确定商品')
      }
      await wait(attached, '挂品成功', waitMs)
    }

    async function fill() {
      await click(() => rows()[0]?.querySelector(SEL.name) || rows()[0], '第一条视频')
      await product()
      await delay()
      const input = await wait(() => first(SEL.title), '标题')
      const ownTitle = (names[0] || folderName || '').replace(/\.[^.]+$/, '').trim()
      if (ownTitle) setReactInputValue(input, ownTitle)
      else {
        const tag = first(SEL.titleTag)
        if (tag) safeClick(tag)
      }
      await wait(() => first(SEL.title)?.value.trim(), '标题生效')
      await delay()
      await gate()
      const topic = first(SEL.topic)
      if (topic) safeClick(topic)
      const claimText = (config.claim || DEFAULTS.claim).trim()
      const claim = () => all(SEL.claim).find(el => visible(el) && el.innerText.trim() === claimText)
      await click(claim, '创作者声明 ' + claimText)
      await wait(() => claim()?.querySelector('input:checked, [aria-checked="true"], .checked') ||
        claim()?.matches('.checked, [aria-checked="true"]'), '声明选中')
    }

    async function applyAll() {
      await click(() => rows()[0]?.querySelector(SEL.apply), '应用至全部')
      const modal = await wait(dialog, '应用至全部弹窗')
      const box = value => modal.querySelector(SEL.box + '[value="' + value + '"]')
      const targets = Object.entries(APPLY_ALL_TARGET_STATES)
      for (const [value, checked] of targets) {
        await delay()
        const input = await wait(() => box(value), value)
        if (input.checked !== checked) {
          if (input.disabled) throw new Error('不可修改：' + value)
          input.click()
          await wait(() => box(value)?.checked === checked, value + ' 生效')
        }
      }
      await click(() => {
        if (all(SEL.box, modal).length !== targets.length ||
            !targets.every(([key, wanted]) => box(key)?.checked === wanted)) {
          throw new Error('应用字段与预期不符')
        }
        return first(SEL.confirm, modal) || first(SEL.footer, modal)
      }, '确认应用')
      await wait(() => !visible(modal), '应用弹窗关闭')
      await wait(() => rows().length === names.length &&
        rows()[0]?.querySelector(SEL.status)?.textContent.includes('已应用') &&
        rows().slice(1).every(row => /已上传|已应用/.test(row.querySelector(SEL.status)?.textContent)),
        '全部视频已应用', 120000)
    }

    function success() {
      return all(SEL.success).some(el => visible(el) &&
        /^(?:全部|批量|视频)?发布成功[！!。]?$/.test(el.innerText.trim()))
    }

    const timer = setInterval(inspect, 300)
    let failSince = null
    const failDebounce = config.uploadFailDebounceMs ?? DEFAULTS.uploadFailDebounceMs
    try {
      await wait(() => {
        const list = rows()
        if (list.length > names.length) throw new Error('编辑器已有额外视频')
        const failed = list.find(row => /失败|错误/.test(row.querySelector(SEL.status)?.textContent))
        if (failed) {
          failSince ??= Date.now()
          if (Date.now() - failSince >= failDebounce) {
            const badName = failed.querySelector(SEL.name)?.textContent.trim() || ''
            const badStatus = failed.querySelector(SEL.status)?.textContent.trim() || ''
            throw new Error(`视频上传失败：${badName ? badName + ' - ' : ''}${badStatus}`)
          }
          return false
        }
        failSince = null
        if (list.length !== names.length || !list.every(row =>
          /已上传|已应用/.test(row.querySelector(SEL.status)?.textContent))) return false
        const pending = [...names]
        for (const row of list) {
          const title = row.querySelector(SEL.name)
          const shown = [title?.title?.trim(), title?.textContent.trim()]
          const index = pending.findIndex(name => shown.includes(name) ||
            shown.includes(name.replace(/\.[^.]+$/, '')))
          if (index < 0) throw new Error('编辑器视频与本批文件不匹配')
          pending.splice(index, 1)
        }
        return true
      }, '全部视频上传', 3600000)
      await status(STATE.FILLING_FORM)
      await fill()
      await status(STATE.APPLYING_ALL)
      await applyAll()
      await status(STATE.PUBLISHING)
      if (success()) throw new Error('存在旧的发布提示，请核对页面')
      if (config.autoPublish) {
        await click(() => first(SEL.publish), '批量发布')
      }
      await gate(MSG.VERIFY)
      while (true) {
        await gate()
        if (success()) break
        await sleep(350)
      }
      await gate(MSG.DONE)
    } finally {
      clearInterval(timer)
    }
  }
})()
