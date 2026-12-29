;(async () => {
  const load = path => import(chrome.runtime.getURL('src/' + path + '.js'))
  const { MSG, SEL, DEFAULTS, PRODUCT_MODES, isWorkspace } = await load('shared/constants')
  const { QueueState, STATE } = await load('shared/state-machine')
  const { planBatches, validBatchSize, MAX_BATCH_SIZE } = await load('shared/batch-planner')
  const { scan, entriesFromFiles, filterEntriesByDate } = await load('shared/directory-entries')
  const { canRead, loadQueue, saveQueue } = await load('storage/handle-store')
  const { detectCaptchaChallenge, sleep } = await load('content/dom-helpers')
  const { fetchBridgeFiles, injectAndConnect } = await load('content/bridge-runner')
  const onPage = () => /^\/page\/unify\/creation-tool\/batch-publish\/?$/.test(location.pathname)
  const resumeKey = 'guanghe-assistant-next'
  const panel = document.createElement('details')
  panel.id = 'gh-batch-panel'
  panel.open = true
  panel.innerHTML = `
    <summary>光合 · 批量发布助手</summary>
    <section>
      <strong role="status"></strong>
      <button data-id="choose">选择商品文件夹或总目录</button>
      <input type="file" webkitdirectory multiple hidden>
      <label>日期匹配 <input data-id="date" type="text" placeholder="可选，如 2026-12-28"></label>
      <label>选品模式 <select data-id="mode">
        <option value="${PRODUCT_MODES.RECOMMEND_FIRST}">等推荐商品选第 1 个</option>
        <option value="${PRODUCT_MODES.MATCH_FOLDER}">按文件夹名匹配商品</option>
      </select></label>
      <label>单批数量上限 <input type="number" min="1" max="${MAX_BATCH_SIZE}"></label>
      <label>创作者声明 <input data-id="claim" type="text"></label>
      <label><input type="checkbox"> 自动点击批量发布</label>
      <div data-id="progress"></div><ol></ol>
      <div class="controls">
        <button data-id="start">开始运行</button>
        <button data-id="pause">暂停</button>
        <button data-id="resume">恢复</button>
        <button data-id="reset">重置进度</button>
      </div>
      <button data-id="verify" hidden>我已核实本批全部发布成功</button>
      <pre role="log"></pre>
    </section>`
  const get = selector => panel.querySelector(selector)
  const button = name => get('[data-id="' + name + '"]')
  const limit = get('[type=number]')
  const dateInput = button('date')
  const modeSelect = button('mode')
  const claim = button('claim')
  const auto = get('[type=checkbox]')
  const fallback = get('[type=file]')
  const log = message => {
    const pre = get('pre')
    pre.textContent = (pre.textContent + new Date().toLocaleTimeString() + ' ' + message + '\n').slice(-3000)
    pre.scrollTop = pre.scrollHeight
  }

  let queue = new QueueState()
  let data = { completed: [], config: { ...DEFAULTS } }
  let entries = [], batches = [], current, id, audio, lastContact, bridgeRun = null
  const bridgeReport = (event, extra = {}) => bridgeRun && chrome.runtime.sendMessage({
    type: MSG.BRIDGE_REPORT, event, jobId: bridgeRun.jobId, batchKey: bridgeRun.batch?.key, ...extra
  }).catch(() => {})
  let loading = true, verifying = false, frameCaptcha = false, finishing = false
  const remaining = () => batches.filter(batch => !data.completed.includes(batch.key))
  const busy = () => loading || !!id || finishing
  const labels = {
    IDLE: '待运行', UPLOADING: '正在添加视频', WAITING_UPLOAD: '等待全部上传',
    FILLING_FORM: '填写表单', APPLYING_ALL: '应用至全部', PUBLISHING: '等待发布结果',
    PAUSED_CAPTCHA: '请手动完成滑块验证', BATCH_DONE: '本批已完成',
    ALL_DONE: '全部完成', ERROR: '已停止，请核对页面后刷新'
  }

  function render() {
    const status = labels[queue.state]
    const warned = queue.state === STATE.PAUSED_CAPTCHA
    panel.classList.toggle('challenge', warned)
    get('strong').textContent = queue.manualPause && !warned ? '已暂停 · ' + status : status
    for (const el of [button('choose'), dateInput, modeSelect, claim, auto]) el.disabled = busy()
    limit.disabled = busy() || data.completed.length > 0
    button('start').disabled = busy() || queue.state === STATE.ERROR ||
      (!remaining().length && (!data.handle || entries.length > 0))
    button('start').textContent = data.handle && !entries.length ? '继续下一批' : '开始运行'
    button('pause').disabled = !id || queue.manualPause || finishing
    button('resume').disabled = !id || !queue.manualPause
    button('reset').disabled = busy()
    button('verify').hidden = !verifying
    button('verify').disabled = queue.blocked
    button('progress').textContent = data.rootName ? data.rootName + ' · 已完成 ' +
      (batches.length - remaining().length) + ' / ' + batches.length + ' 批' : '请选择目录'
    get('ol').replaceChildren(...batches.map(batch => {
      const li = document.createElement('li')
      const state = data.completed.includes(batch.key) ? '完成' : batch === current ? status : '待处理'
      li.textContent = `${batch.folderName} #${batch.part} · ${batch.entries.length} 条 · ${state}`
      return li
    }))
  }

  function beep() {
    try {
      audio ??= new AudioContext()
      void audio.resume()
      const tone = audio.createOscillator()
      tone.frequency.value = 880
      tone.connect(audio.destination)
      tone.start()
      tone.stop(audio.currentTime + 0.25)
    } catch { log('浏览器未允许提示音') }
  }
  const notify = done => chrome.runtime.sendMessage({ type: MSG.NOTIFY, done })
    .then(result => { if (!result) log('请检查桌面通知权限') })

  function inspect() {
    if (!id) return
    const before = queue.state
    queue.captcha(frameCaptcha || detectCaptchaChallenge(document))
    if (queue.state === before) return
    if (queue.state === STATE.PAUSED_CAPTCHA) {
      panel.open = true
      beep()
      void notify(false)
      log('检测到滑块，等待人工验证')
      void bridgeReport('PAUSED_CAPTCHA', { state: 'PAUSED_CAPTCHA', message: '等待人工完成滑块验证' })
    } else log(queue.manualPause ? '验证结束，仍为手动暂停' : '验证结束，继续运行')
    render()
  }

  async function gate() {
    while (id && onPage()) {
      inspect()
      if (!queue.blocked) return
      await sleep(300)
    }
    throw new Error('运行已中断')
  }

  function fail(error) {
    void bridgeReport('ERROR', { state: 'ERROR', message: error.message })
    bridgeRun = null
    id = null
    verifying = finishing = frameCaptcha = false
    queue.advance(STATE.ERROR)
    log(error.message)
    render()
  }

  async function finish() {
    if (!id || finishing) return
    inspect()
    if (queue.blocked || !verifying) return
    finishing = true
    verifying = false
    queue.advance(STATE.BATCH_DONE)
    if (bridgeRun) {
      await bridgeReport('BATCH_DONE', { state: 'BATCH_DONE', message: current.folderName + ' 本批完成' })
      const doneAll = bridgeRun.doneCount + 1 >= bridgeRun.totalCount
      bridgeRun = null
      if (doneAll) {
        queue.advance(STATE.ALL_DONE)
        id = null
        finishing = false
        render()
        void notify(true)
        return
      }
      if (!onPage()) { id = null; finishing = false; return }
      log('5 秒后刷新并继续下一远程批次')
      await sleep(DEFAULTS.batchDelay)
      if (!onPage()) { id = null; finishing = false; return }
      await gate()
      location.reload()
      return
    }
    const next = { ...data, completed: [...data.completed, current.key] }
    await saveQueue(next)
    data = next
    if (!onPage()) { id = null; finishing = false; return }
    log('本批完成，进度已保存')
    render()
    if (!remaining().length) {
      await gate()
      queue.advance(STATE.ALL_DONE)
      id = null
      finishing = false
      render()
      void notify(true)
      return
    }
    log(data.handle ? '5 秒后刷新并继续' : '刷新后请重新选择同一目录继续')
    await sleep(DEFAULTS.batchDelay)
    await gate()
    if (data.handle) {
      const marker = crypto.randomUUID()
      await chrome.storage.local.set({ [resumeKey]: marker })
      await gate()
      sessionStorage.setItem(resumeKey, marker)
    }
    location.reload()
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id || msg.type === MSG.START) return
    if (msg.type === MSG.BRIDGE_STOP) {
      if (id) fail(new Error('已收到远程停止指令'))
      return reply({ accepted: true })
    }
    if (msg.type === MSG.BRIDGE_RUN_BATCH) {
      if (!onPage() || busy()) return reply({ accepted: false })
      reply({ accepted: true })
      void run(() => startBridgeBatch(msg))
      return
    }
    if (!id || msg.id !== id || finishing) return reply({ active: false })
    lastContact = Date.now()
    try {
      frameCaptcha = msg.challenge ?? frameCaptcha
      inspect()
      if (msg.type === MSG.ERROR) throw new Error(msg.error)
      if (!queue.blocked) {
        if (msg.type === MSG.PUBLISH_IDS && Array.isArray(msg.records)) {
          void chrome.storage.local.get('publishMappings').then(({ publishMappings = [] }) => {
            const stamped = msg.records.map(r => ({
              ...r, folderName: msg.folderName || current?.folderName || '',
              capturedAt: new Date().toISOString()
            }))
            const next = [...publishMappings, ...stamped].slice(-500)
            return chrome.storage.local.set({ publishMappings: next })
          }).catch(() => {})
          log('捕获上传/发布标识 ' + msg.records.length + ' 条')
        } else if (msg.type === MSG.STATUS) {
          queue.advance(msg.state)
          log(labels[msg.state])
          render()
        } else if (msg.type === MSG.VERIFY) {
          verifying = true
          void bridgeReport('VERIFY', { state: 'PUBLISHING' })
          log(data.config.autoPublish ? '已点击发布，等待成功提示' : '请核对后手动点击页面的批量发布')
          log('如未自动识别结果，请核实全部成功后手动确认')
          render()
        } else if (msg.type === MSG.DONE) void finish().catch(fail)
      }
      reply({ active: true, blocked: queue.blocked })
    } catch (error) {
      fail(error)
      reply({ active: false })
    }
  })

  function validLimit() {
    return validBatchSize(limit.valueAsNumber)
  }

  function plan() {
    const { matchedDir, entries: scoped } = filterEntriesByDate(entries, dateInput.value)
    batches = planBatches(scoped, limit.valueAsNumber)
    if (dateInput.value.trim() && !matchedDir) log('未找到匹配日期「' + dateInput.value.trim() + '」的子目录')
    else if (matchedDir) log('已匹配日期目录：' + matchedDir)
    if (!batches.length) log('未发现视频，请检查所选目录及其子目录')
    render()
  }

  async function choose(handle, files) {
    if (!validLimit()) throw new Error('请先填写有效单批数量')
    const rootName = handle?.name || files[0].webkitRelativePath.split('/')[0]
    const same = handle && data.handle ? await handle.isSameEntry(data.handle) :
      !handle && !data.handle && rootName === data.rootName
    if (!same && data.completed.length && !confirm('更换目录将清空当前进度，是否继续？')) return
    const selected = handle ? await scan(handle) : entriesFromFiles(files, rootName)
    const next = { ...data, handle, rootName, completed: same ? data.completed : [] }
    await saveQueue(next)
    data = next
    entries = selected
    current = null
    queue = new QueueState()
    plan()
  }

  async function start(gesture) {
    if (!entries.length && data.handle) {
      if (!await canRead(data.handle, gesture)) return log('请点击「继续下一批」授权读取目录')
      entries = await scan(data.handle)
    }
    if (!validLimit() || !claim.value.trim()) throw new Error('请检查配置')
    data.config = {
      ...DEFAULTS, maxBatchSize: limit.valueAsNumber, claim: claim.value.trim(),
      autoPublish: auto.checked, dateFilter: dateInput.value.trim(), productMode: modeSelect.value
    }
    plan()
    if (data.completed.some(key => !batches.some(batch => batch.key === key))) {
      throw new Error('素材已变化，请核对已发布内容再重置进度')
    }
    current = remaining()[0]
    if (!current) return log('没有待处理批次')
    await saveQueue(data)
    id = crypto.randomUUID()
    lastContact = null
    queue.advance(STATE.UPLOADING)
    log('开始 ' + current.folderName + ' 第 ' + current.part + ' 批')
    render()
    lastContact = await injectAndConnect({
      files: current.entries.map(e => e.file), id, folderName: current.folderName,
      config: data.config, gate,
      onWaiting: () => { queue.advance(STATE.WAITING_UPLOAD); render() }
    })
  }

  async function startBridgeBatch(msg) {
    bridgeRun = msg
    current = { key: msg.batch.key, folderName: msg.batch.folderName, part: msg.batch.part, entries: [] }
    id = crypto.randomUUID()
    lastContact = null
    queue = new QueueState()
    queue.advance(STATE.UPLOADING)
    log(`远程任务 ${msg.doneCount + 1}/${msg.totalCount}：${current.folderName} #${current.part}`)
    render()
    await bridgeReport('UPLOADING', { state: 'UPLOADING', message: '拉取本地视频并注入' })
    const files = await fetchBridgeFiles(msg.bridgeUrl, msg.jobId, msg.batch)
    lastContact = await injectAndConnect({
      files, id, folderName: current.folderName, config: { ...DEFAULTS, ...msg.config }, gate,
      onWaiting: () => { queue.advance(STATE.WAITING_UPLOAD); render() }
    })
  }

  async function run(task) {
    loading = true
    render()
    try { await task() }
    catch (error) {
      if (id) fail(error)
      else if (error.name !== 'AbortError') log(error.message)
    } finally {
      loading = false
      render()
    }
  }

  button('choose').onclick = () => run(async () => {
    if (window.showDirectoryPicker) {
      try { return await choose(await window.showDirectoryPicker()) }
      catch (error) {
        if (!['SecurityError', 'NotSupportedError'].includes(error.name)) throw error
      }
    }
    fallback.value = ''
    fallback.click()
  })
  fallback.onchange = () => fallback.files.length && run(() => choose(null, fallback.files))
  limit.onchange = () => { if (limit.value && limit.checkValidity()) plan() }
  dateInput.onchange = () => { if (entries.length) plan() }
  button('start').onclick = () => {
    try { audio ??= new AudioContext() } catch {}
    void run(() => start(true))
  }
  button('pause').onclick = () => { queue.manualPause = true; render() }
  button('resume').onclick = () => { queue.manualPause = false; render() }
  button('verify').onclick = () => finish().catch(fail)
  button('reset').onclick = () => run(async () => {
    if (!confirm('清空进度会允许重复发布，确定重置？')) return
    await saveQueue({ ...data, completed: [] })
    location.reload()
  })

  async function mount() {
    document.body.append(panel)
    const marker = sessionStorage.getItem(resumeKey)
    const resume = marker && marker === (await chrome.storage.local.get(resumeKey))[resumeKey]
    if (resume) await chrome.storage.local.remove(resumeKey)
    sessionStorage.removeItem(resumeKey)
    data = await loadQueue() || data
    limit.value = data.config.maxBatchSize
    dateInput.value = data.config.dateFilter || ''
    modeSelect.value = data.config.productMode || PRODUCT_MODES.RECOMMEND_FIRST
    claim.value = data.config.claim
    auto.checked = data.config.autoPublish
    void chrome.runtime.sendMessage({ type: MSG.BRIDGE_REPORT, event: 'READY_NEXT' }).catch(() => {})
    if (resume && data.handle) return start(false)
    if (await canRead(data.handle)) {
      entries = await scan(data.handle)
      plan()
    } else if (data.handle) log('点击「继续下一批」恢复目录访问')
    else if (data.rootName) log('请重新选择同一目录以恢复进度')
  }

  function tick() {
    if (onPage()) {
      if (!panel.isConnected) {
        if (id) document.body.append(panel)
        else void run(mount)
      }
      inspect()
      if (id && lastContact && !finishing && !queue.blocked && !verifying &&
          Date.now() - lastContact > 120000) fail(new Error('编辑器失去连接，请检查本批状态'))
    } else if (panel.isConnected || (id && verifying)) {
      if (id && isWorkspace(location.pathname) && verifying) void finish().catch(fail)
      else if (id && !finishing) fail(new Error('已离开批量发布页'))
      panel.remove()
    }
  }
  tick()
  setInterval(tick, 300)
})()
