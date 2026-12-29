import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

export const REMOTE_SYNC_PY = `
import json, re, sqlite3, sys
from datetime import datetime, timedelta

data = json.load(sys.stdin)
db_path = data["dbPath"]
items = data.get("items") or []

def title_key(s):
    return re.sub(r"[！!～~。.…\\s]+$", "", (s or "").strip())

def map_status(raw):
    if "违规" in raw:
        return "violation"
    if any(w in raw for w in ("不通过", "未通过", "驳回")):
        return "audit_rejected"
    return "audit_passed" if "通过" in raw else "submitted"

def norm_int(v):
    if v is None or v == "":
        return None
    try:
        n = int(v)
        return n if n >= 0 else None
    except Exception:
        return None

pending = {"submitted", "filled_waiting_slider", "queued"}
since_date = (datetime.now() - timedelta(days=30)).strftime("%Y-%m-%d")

conn = sqlite3.connect(db_path, timeout=15.0)
conn.row_factory = sqlite3.Row
conn.execute("PRAGMA busy_timeout = 15000")
cur = conn.cursor()

work_ids = [str(it.get("workId")).strip() for it in items if it.get("workId") not in (None, "")]
if work_ids:
    placeholders = ",".join("?" for _ in work_ids)
    sql = f"""
      SELECT id, short_title, batch_date, guanghe_content_id, publish_status,
             scheduled_publish_at, guanghe_status_raw, guanghe_reject_reason, views_24h, likes_24h
      FROM mixcut_candidates
      WHERE batch_date >= ? OR guanghe_content_id IN ({placeholders})
      ORDER BY updated_at DESC, id DESC
    """
    rows = [dict(r) for r in cur.execute(sql, [since_date, *work_ids]).fetchall()]
else:
    rows = [dict(r) for r in cur.execute("""
      SELECT id, short_title, batch_date, guanghe_content_id, publish_status,
             scheduled_publish_at, guanghe_status_raw, guanghe_reject_reason, views_24h, likes_24h
      FROM mixcut_candidates
      WHERE batch_date >= ?
      ORDER BY updated_at DESC, id DESC
    """, [since_date]).fetchall()]

by_id = {}
by_work = {}
by_title = {}
for r in rows:
    by_id[r["id"]] = r
    wid = r.get("guanghe_content_id")
    if wid and wid not in by_work:
        by_work[wid] = r["id"]
    if (r.get("batch_date") or "") >= since_date:
        tk = title_key(r.get("short_title"))
        if tk:
            by_title.setdefault(tk, []).append(r)

def find_by_id(cid):
    if cid in by_id:
        return by_id[cid]
    row = cur.execute("""
      SELECT id, short_title, batch_date, guanghe_content_id, publish_status,
             scheduled_publish_at, guanghe_status_raw, guanghe_reject_reason, views_24h, likes_24h
      FROM mixcut_candidates WHERE id = ?
    """, [cid]).fetchone()
    if not row:
        return None
    d = dict(row)
    by_id[d["id"]] = d
    return d

def choose_by_title(keys, item, work_id):
    day = (item.get("publishTime") or "")[:10]
    audit = (item.get("auditStatus") or "").strip()
    best = None
    best_score = -1
    for k in keys:
        if work_id and k.get("guanghe_content_id") and k["guanghe_content_id"] != work_id:
            continue
        k_day = (k.get("scheduled_publish_at") or k.get("batch_date") or "")[:10]
        same_day = bool(day and k_day == day)
        replay = (not work_id) and bool(audit) and (k.get("guanghe_status_raw") == audit) and ((not day) or same_day)
        score = (4 if replay else 0) + (2 if k.get("publish_status") in pending else 0) + (1 if same_day else 0)
        if score > best_score:
            best = k
            best_score = score
    return best["id"] if best else None

unmatched = []
updated = 0
now_iso = datetime.now().strftime("%Y-%m-%dT%H:%M:%S")

with conn:
    for item in items:
        work_id = str(item.get("workId") or "").strip()
        title = str(item.get("title") or "").strip()
        cand = None
        cid_raw = item.get("candidateId")
        if cid_raw not in (None, ""):
            try:
                cand = find_by_id(int(cid_raw))
            except Exception:
                cand = None
        if not cand:
            cid = by_work.get(work_id) if work_id else None
            if not cid:
                cid = choose_by_title(by_title.get(title_key(title), []), item, work_id)
            if cid:
                cand = find_by_id(cid)
        if not cand:
            unmatched.append({"workId": work_id, "title": title})
            continue

        raw_status = str(item.get("auditStatus") or "").strip()
        pub_status = map_status(raw_status) if raw_status else cand["publish_status"]
        rejected = pub_status in ("audit_rejected", "violation")
        new_wid = work_id or cand.get("guanghe_content_id")
        new_raw = raw_status or cand.get("guanghe_status_raw")
        new_reason = ((item.get("rejectReason") or "").strip() or cand.get("guanghe_reject_reason") or "") if rejected else None
        views = norm_int(item.get("views"))
        likes = norm_int(item.get("likes"))
        new_views = views if views is not None else (cand.get("views_24h") or 0)
        new_likes = likes if likes is not None else (cand.get("likes_24h") or 0)

        if (
            pub_status == cand.get("publish_status")
            and new_wid == cand.get("guanghe_content_id")
            and new_raw == cand.get("guanghe_status_raw")
            and (new_reason or None) == (cand.get("guanghe_reject_reason") or None)
            and new_views == (cand.get("views_24h") or 0)
            and new_likes == (cand.get("likes_24h") or 0)
        ):
            continue

        cur.execute("""
          UPDATE mixcut_candidates SET
            publish_status = ?,
            guanghe_content_id = ?,
            guanghe_status_raw = ?,
            guanghe_reject_reason = ?,
            views_24h = ?,
            likes_24h = ?,
            updated_at = ?
          WHERE id = ?
        """, [pub_status, new_wid, new_raw, new_reason or None, new_views, new_likes, now_iso, cand["id"]])
        updated += 1
        old_wid = cand.get("guanghe_content_id")
        cand["publish_status"] = pub_status
        cand["guanghe_content_id"] = new_wid
        cand["guanghe_status_raw"] = new_raw
        cand["guanghe_reject_reason"] = new_reason or None
        cand["views_24h"] = new_views
        cand["likes_24h"] = new_likes
        if work_id:
            if old_wid and by_work.get(old_wid) == cand["id"]:
                del by_work[old_wid]
            by_work[work_id] = cand["id"]

print(json.dumps({"ok": True, "total": len(items), "matched": len(items) - len(unmatched), "updated": updated, "unmatched": unmatched}, ensure_ascii=False))
`.trim()

function runProcess(cmd, args, { env, input, timeoutMs = 30000 }) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`SSH 执行超时 (${timeoutMs}ms)`))
    }, timeoutMs)
    child.stdout.on('data', chunk => { stdout += chunk.toString('utf8') })
    child.stderr.on('data', chunk => { stderr += chunk.toString('utf8') })
    child.on('error', err => { clearTimeout(timer); reject(err) })
    child.on('close', code => {
      clearTimeout(timer)
      if (code !== 0) return reject(new Error(`SSH 退出码 ${code}: ${stderr.trim() || stdout.trim()}`))
      resolve(stdout.trim())
    })
    child.stdin.end(input)
  })
}

export function createSshSync({
  host = '', port = 22, user = '', password = '', keyPath = '', dbPath = '',
  remotePython = 'python3', strictHostKey = 'accept-new', timeoutMs = 30000, runner = runProcess
} = {}) {
  const enabled = Boolean(host && user && dbPath)

  async function sync(rawBody) {
    if (!enabled) throw new Error('未配置 SSH_HOST / SSH_USER / SSH_DB_PATH')
    const parsed = typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody
    const items = Array.isArray(parsed?.items) ? parsed.items : []
    const payload = JSON.stringify({ dbPath, items })

    const args = ['-o', `StrictHostKeyChecking=${strictHostKey}`, '-o', 'ConnectTimeout=10', '-p', String(port || 22)]
    const env = { ...process.env }
    let askpassDir = ''

    try {
      if (keyPath) {
        args.push('-i', keyPath, '-o', 'BatchMode=yes')
      } else if (password) {
        askpassDir = await mkdtemp(path.join(tmpdir(), 'gh-askpass-'))
        const isWin = process.platform === 'win32'
        const scriptPath = path.join(askpassDir, isWin ? 'askpass.cmd' : 'askpass.sh')
        env.GH_SSH_PASS = password
        if (isWin) {
          await writeFile(scriptPath, '@echo off\r\necho %GH_SSH_PASS%\r\n', 'utf8')
        } else {
          await writeFile(scriptPath, '#!/bin/sh\nprintf "%s\\n" "$GH_SSH_PASS"\n', { mode: 0o700 })
        }
        env.SSH_ASKPASS = scriptPath
        env.SSH_ASKPASS_REQUIRE = 'force'
        env.DISPLAY = env.DISPLAY || '1'
      }

      const encodedScript = Buffer.from(REMOTE_SYNC_PY, 'utf8').toString('base64')
      const remoteCmd = `${remotePython} -c "import base64;exec(base64.b64decode('${encodedScript}').decode())"`
      args.push(`${user}@${host}`, remoteCmd)

      const out = await runner('ssh', args, { env, input: payload, timeoutMs })
      const line = out.split(/\r?\n/).filter(Boolean).pop() || '{}'
      const ack = JSON.parse(line)
      if (!ack?.ok) throw new Error('远端 SSH SQLite 同步返回异常')
      return ack
    } finally {
      if (askpassDir) await rm(askpassDir, { recursive: true, force: true }).catch(() => {})
    }
  }

  return { enabled, sync }
}
