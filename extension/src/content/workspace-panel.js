;(async () => {
  const load = path => import(chrome.runtime.getURL('src/' + path + '.js'))
  const { MSG, isWorkspace } = await load('shared/constants')
  const { buildSyncPayload, attachPublishMappings } = await load('shared/works-parser')
  const { collectWorks } = await load('content/workspace-collector')
  const onPage = () => isWorkspace(location.pathname)

  function mount() {
    const host = document.createElement('div')
    host.id = 'gh-works-panel'
    const root = host.attachShadow({ mode: 'closed' })
    root.innerHTML = `
      <style>
        :host { all:initial; position:fixed; right:18px; bottom:24px; z-index:99999;
          color:#143745; font:14px/1.6 system-ui,sans-serif }
        details { width:min(354px,92vw); max-height:90vh; overflow:auto; background:white;
          border:1px solid #cad7dc; border-radius:14px; box-shadow:0 10px 36px #12273826 }
        summary { cursor:pointer; font-weight:600; padding:12px 16px; color:white; background:#143745 }
        .paused summary { background:#ad360d }
        section, fieldset { display:grid; gap:8px; padding:12px }
        fieldset { margin:0; border:1px solid #cad7dc; border-radius:8px; min-width:0 }
        div { display:flex; gap:6px }
        button,input { font:inherit; border-radius:6px; padding:6px; min-width:0 }
        button { flex:1; border:none; color:inherit; background:#e9f0f3; cursor:pointer }
        button:disabled { opacity:.48; cursor:default }
        button:enabled:hover { filter:brightness(.93) }
        #all { background:#007465; color:white }
        input { border:1px solid #cad7dc; width:100%; box-sizing:border-box }
        strong { color:#006758 }
        pre { background:#f3f7f8; margin:0; padding:8px; font:13px/1.6 system-ui;
          white-space:pre-wrap; max-height:120px; overflow:auto; overflow-wrap:anywhere }
        pre:empty { display:none }
        #warnings { color:#992c07 }
        small { color:#47606a }
      </style>
      <details open>
        <summary>光合 · 作品采集</summary>
        <section>
          <strong role="status">采集期间请保持筛选条件和页码不变</strong>
          <div><button id="current">采集当前页</button><button id="all">采集全部页</button>
            <button id="stop" disabled>停止</button></div>
          <span id="stats">尚未采集</span>
          <pre id="preview"></pre><pre id="warnings"></pre>
          <div><button id="copy" disabled>复制 JSON</button><button id="export" disabled>导出 JSON</button></div>
          <fieldset disabled>
            <legend>可选回传 · 配置仅保存在本机</legend>
            <input id="url" aria-label="目标地址" placeholder="HTTPS 目标地址" type="url" autocomplete="off">
            <div><input id="name" aria-label="Header 名" placeholder="Header 名（可选）" autocomplete="off">
              <input id="value" aria-label="Header 值" placeholder="Header 值" type="password" autocomplete="off"></div>
            <div><button id="save">保存配置</button><button id="send" disabled>回传数据</button></div>
            <small>请先填写目标地址并保存</small>
          </fieldset>
          <output></output>
        </section>
      </details>`
    document.body.append(host)
    const $ = selector => root.querySelector(selector)
    const status = message => { $('strong').textContent = message }
    const report = message => { $('output').textContent = message }
    let running = false, stopped = false, sending = false, dirty = false, config
    let items = [], meta, audio, publishMappings = [], titleMappings = []
    const payload = () => buildSyncPayload(attachPublishMappings(items, publishMappings, titleMappings), meta)
    const json = () => JSON.stringify(payload(), null, 2)

    function controls() {
      $('#current').disabled = $('#all').disabled = running || sending
      $('#stop').disabled = !running || stopped
      $('#copy').disabled = $('#export').disabled = running || !items.length
      $('#send').disabled = running || sending || !config?.url || dirty || !items.length
      $('small').textContent = !$('#url').value.trim() ? '请先填写目标地址并保存'
        : dirty ? '请先保存当前配置' : !items.length ? '采集后可手动回传' : '目标域名需允许跨域或具备扩展权限'
    }

    function preview() {
      const count = pattern => items.filter(item => pattern.test(item.auditStatus)).length
      const failed = count(/不通过|未通过|驳回|拒绝/)
      const passed = count(/^(?!.*(?:不通过|未通过|驳回|拒绝)).*通过/)
      const pending = count(/审核中|待审核|审核进行中/)
      $('#stats').textContent = '已采 ' + items.length + ' / 页面总数 ' + (meta.total ?? '未知') +
        ' · 通过 ' + passed + ' · 不通过 ' + failed + ' · 审核中 ' + pending
      $('#preview').textContent = items.slice(0, 3).map(item =>
        item.title + ' · ' + item.auditStatus + '\n' + item.workId + ' · ' + item.publishTime +
        '\n播放 ' + item.views + ' · 赞 ' + item.likes + ' · 藏 ' + item.favorites + ' · 评 ' + item.comments +
        (item.rejectReason ? '\n' + item.rejectReason : '')).join('\n\n')
    }

    function pause(active) {
      $('details').classList.toggle('paused', active)
      if (!active) return status('验证结束，继续采集')
      if (meta?.commandId) void chrome.runtime.sendMessage({
        type: MSG.BRIDGE_REPORT, event: 'PAUSED_CAPTCHA', state: 'PAUSED_CAPTCHA'
      }).catch(() => {})
      $('details').open = true
      status('已暂停，请手动完成登录或滑块验证，完成后自动继续')
      void chrome.runtime.sendMessage({ type: MSG.NOTIFY, workspace: true }).catch(() => {})
      try {
        const tone = audio.createOscillator()
        tone.connect(audio.destination)
        tone.start()
        tone.stop(audio.currentTime + 0.3)
      } catch {}
    }

    async function start(all, { sinceTime, commandId } = {}) {
      running = true
      stopped = false
      items = []
      const stored = await chrome.storage.local.get(['publishMappings', 'titleMappings'])
      publishMappings = stored.publishMappings || []
      titleMappings = stored.titleMappings || []
      meta = { sinceTime, commandId, scope: all ? 'all' : 'current', startedAt: new Date().toISOString(), complete: false }
      const warnings = []
      $('#warnings').textContent = ''
      report('')
      controls()
      preview()
      status('正在读取作品列表…')
      try {
        audio ??= new AudioContext()
        void audio.resume().catch(() => {})
      } catch {}
      try {
        meta.total = await collectWorks(all, {
          sinceTime,
          check() {
            if (stopped || !onPage() || !host.isConnected) throw new Error('已停止，保留已采完的页面')
          },
          pause,
          progress(data, total, page) {
            items = data
            meta.total = total
            preview()
            status('已采集第 ' + page + ' 页')
          },
          warn(id) {
            warnings.push(id)
            $('#warnings').textContent = '驳回原因超时，已留空（' + warnings.length + '）\n' + warnings.slice(-5).join('\n')
          }
        })
        meta.complete = true
        status(items.length ? '采集完成，请核对数据' : '当前列表没有作品')
      } catch (error) {
        status(error.message)
      } finally {
        meta.reasonTimeouts = warnings
        running = false
        $('details').classList.remove('paused')
        preview()
        controls()
      }
    }
    $('#current').onclick = () => start(false)
    $('#all').onclick = () => start(true)
    $('#stop').onclick = () => {
      stopped = true
      status('正在停止…')
      controls()
    }
    $('#copy').onclick = async () => {
      try {
        await navigator.clipboard.writeText(json())
        report('JSON 已复制')
      } catch { report('无法访问剪贴板，请导出 JSON') }
    }
    $('#export').onclick = () => {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([json()], { type: 'application/json' }))
      link.download = 'guanghe-works-' + Date.now() + '.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 10000)
    }

    const fields = $('fieldset')
    fields.oninput = () => {
      dirty = true
      report('')
      controls()
    }
    chrome.storage.local.get('workSync').then(({ workSync }) => {
      config = workSync
      $('#url').value = config?.url || ''
      const [name, value] = Object.entries(config?.headers || {})[0] || ['', '']
      $('#name').value = name
      $('#value').value = value
      fields.disabled = false
      controls()
    }).catch(() => report('读取本地配置失败，回传不可用'))

    $('#save').onclick = async () => {
      const url = $('#url').value.trim()
      const name = $('#name').value.trim()
      const value = $('#value').value.trim()
      if (url) {
        if (!URL.canParse(url) || new URL(url).protocol !== 'https:' ||
            new URL(url).username || new URL(url).password) return report('请填写不含账号密码的 HTTPS 地址')
        if (!!name !== !!value || /^(cookie2?|content-type|host|origin|referer|sec-.*|proxy-.*)$/i.test(name)) {
          return report('请成对填写有效的鉴权 Header，或两项均留空')
        }
        try { if (name) new Headers([[name, value]]) } catch { return report('Header 格式无效') }
      }
      const workSync = { url, headers: url && name ? { [name]: value } : {} }
      fields.disabled = true
      try {
        await chrome.storage.local.set({ workSync })
        if (!url) $('#name').value = $('#value').value = ''
        config = workSync
        dirty = false
        report(url ? '配置已保存' : '回传配置已清空')
      } catch { report('保存失败') }
      finally { fields.disabled = false; controls() }
    }
    $('#send').onclick = async () => {
      sending = fields.disabled = true
      controls()
      report('正在回传…')
      try {
        const result = await chrome.runtime.sendMessage({ type: MSG.WORK_SYNC_POST, ...config, payload: payload() })
        report(result?.ok ? '回传成功 · HTTP ' + result.status : result?.error || '回传失败')
      } catch { report('回传失败，请检查扩展状态') }
      finally { sending = fields.disabled = false; controls() }
    }
    const onRemote = (msg, sender, reply) => {
      if (sender.id !== chrome.runtime.id) return
      if (msg.type === 'GH_WORKSPACE_BUSY') return reply({ busy: running || sending })
      if (msg.type === MSG.BRIDGE_STOP) {
        if (running) { stopped = true; status('已收到远程停止指令'); controls() }
        return reply({ accepted: true })
      }
      if (msg.type === MSG.BRIDGE_COLLECT_WORKS) {
        if (running || sending) return reply({ accepted: false })
        reply({ accepted: true })
        void start(msg.scope !== 'current', msg).then(() => chrome.runtime.sendMessage({
          type: MSG.BRIDGE_REPORT, event: meta.complete ? 'WORKS_COLLECTED' : 'ERROR', state: meta.complete ? 'DONE' : 'ERROR',
          message: meta.complete ? '采集完成 ' + items.length + ' 条' : $('strong').textContent, payload: payload()
        }).catch(() => {}))
      }
    }
    chrome.runtime.onMessage.addListener(onRemote)
    return () => {
      chrome.runtime.onMessage.removeListener(onRemote)
      stopped = true
      host.remove()
      void audio?.close()
    }
  }

  let unmount
  function route() {
    if (onPage()) unmount ??= mount()
    else if (unmount) {
      unmount()
      unmount = null
    }
  }
  route()
  setInterval(route, 300)
})()
