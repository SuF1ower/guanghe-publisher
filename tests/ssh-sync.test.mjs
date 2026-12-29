import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createSshSync, REMOTE_SYNC_PY } from '../bridge/ssh-sync.mjs'

const execFileAsync = promisify(execFile)

test('createSshSync 使用 SSH_ASKPASS 传递密码并解析远端 JSON 结果', async () => {
  let captured = null
  const ssh = createSshSync({
    host: '10.0.0.8',
    port: 2222,
    user: 'root',
    password: 'demo-password',
    dbPath: '/srv/ManonGuangHe/storage/guanghe.db',
    runner: async (cmd, args, opts) => {
      captured = { cmd, args, env: opts.env, input: opts.input }
      return JSON.stringify({ ok: true, total: 1, matched: 1, updated: 1, unmatched: [] })
    }
  })

  assert.equal(ssh.enabled, true)
  const ack = await ssh.sync(JSON.stringify({ items: [{ candidateId: 12, workId: '999', auditStatus: '公域审核通过' }] }))
  assert.equal(ack.ok, true)
  assert.equal(ack.updated, 1)
  assert.equal(captured.cmd, 'ssh')
  assert.ok(captured.args.includes('root@10.0.0.8'))
  assert.ok(captured.args.includes('2222'))
  assert.equal(captured.env.GH_SSH_PASS, 'demo-password')
  assert.equal(captured.env.SSH_ASKPASS_REQUIRE, 'force')
  assert.equal(JSON.parse(captured.input).dbPath, '/srv/ManonGuangHe/storage/guanghe.db')
})

test('REMOTE_SYNC_PY 可真实更新 SQLite mixcut_candidates 并保留非空驳回原因', async t => {
  let pyBin = 'python'
  try {
    await execFileAsync('python', ['--version'])
  } catch {
    try {
      await execFileAsync('python3', ['--version'])
      pyBin = 'python3'
    } catch {
      t.skip('本机未安装 python，跳过真实 SQLite 脚本验证')
      return
    }
  }

  const dir = await mkdtemp(path.join(tmpdir(), 'gh-ssh-sql-'))
  const dbPath = path.join(dir, 'guanghe.db')
  try {
    const initScript = `
import sqlite3, sys
conn = sqlite3.connect(sys.argv[1])
conn.execute("""
  CREATE TABLE mixcut_candidates (
    id INTEGER PRIMARY KEY,
    short_title TEXT,
    batch_date TEXT,
    guanghe_content_id TEXT,
    publish_status TEXT,
    scheduled_publish_at TEXT,
    guanghe_status_raw TEXT,
    guanghe_reject_reason TEXT,
    views_24h INTEGER DEFAULT 0,
    likes_24h INTEGER DEFAULT 0,
    updated_at TEXT
  )
""")
conn.execute("INSERT INTO mixcut_candidates VALUES (1, '松木消毒液实测', '2026-12-29', NULL, 'submitted', NULL, NULL, NULL, 0, 0, '2026-12-29T10:00:00')")
conn.execute("INSERT INTO mixcut_candidates VALUES (2, '松木消毒液实测', '2026-12-29', NULL, 'queued', NULL, NULL, NULL, 0, 0, '2026-12-29T09:00:00')")
conn.commit()
`
    await execFileAsync(pyBin, ['-c', initScript, dbPath])

    const ssh = createSshSync({
      host: '127.0.0.1',
      user: 'local',
      dbPath,
      runner: async (_cmd, _args, opts) => {
        return execFileSync(pyBin, ['-c', REMOTE_SYNC_PY], { input: opts.input, encoding: 'utf8' }).trim()
      }
    })

    const r1 = await ssh.sync({
      items: [
        { workId: '1001', title: '松木消毒液实测！', auditStatus: '公域审核不通过', rejectReason: '与商品无关', views: 12, likes: 3 },
        { workId: '1002', title: '松木消毒液实测～', auditStatus: '公域审核通过', views: 88, likes: 9 }
      ]
    })
    assert.deepEqual(r1, { ok: true, total: 2, matched: 2, updated: 2, unmatched: [] })

    // 空串 rejectReason 重放不清空已有驳回原因
    const r2 = await ssh.sync({
      items: [
        { workId: '1001', title: '松木消毒液实测！', auditStatus: '公域审核不通过', rejectReason: '', views: 12, likes: 3 }
      ]
    })
    assert.equal(r2.updated, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
