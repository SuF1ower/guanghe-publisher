import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createManonClient, deriveBaseUrl } from '../bridge/manon-client.mjs'

test('deriveBaseUrl 优先使用 baseUrl，否则从 syncUrl 提取 origin', () => {
  assert.equal(deriveBaseUrl('https://gh.example.com/', ''), 'https://gh.example.com')
  assert.equal(deriveBaseUrl('', 'https://gh.example.com/api/guanghe/works/sync'), 'https://gh.example.com')
  assert.equal(deriveBaseUrl('', ''), '')
})

test('账号密码自动登录、缓存复用与 401 自动续期重试', async () => {
  let loginCount = 0
  let apiCalls = 0
  const fetchImpl = async (url, init = {}) => {
    if (url.endsWith('/api/auth/login')) {
      loginCount++
      const body = JSON.parse(init.body)
      assert.equal(body.username, 'admin')
      assert.equal(body.password, 'secret')
      return new Response(JSON.stringify({ token: `jwt-${loginCount}` }), { status: 200 })
    }
    apiCalls++
    const auth = init.headers?.Authorization
    if (apiCalls === 2) {
      assert.equal(auth, 'Bearer jwt-1')
      return new Response('unauthorized', { status: 401 })
    }
    if (apiCalls === 3) {
      assert.equal(auth, 'Bearer jwt-2')
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    assert.equal(auth, 'Bearer jwt-1')
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  }

  const client = createManonClient({
    baseUrl: 'https://gh.example.com',
    username: 'admin',
    password: 'secret',
    fetchImpl
  })
  assert.equal(client.syncUrl, 'https://gh.example.com/api/guanghe/works/sync')

  const r1 = await client.authedFetch('https://gh.example.com/api/test')
  assert.equal(r1.status, 200)
  assert.equal(loginCount, 1)

  const r2 = await client.authedFetch('https://gh.example.com/api/test')
  assert.equal(r2.status, 200)
  assert.equal(loginCount, 2)
  assert.equal(apiCalls, 3)
})

test('pullBundle 支持异步打包轮询、下载解压与同日幂等跳过', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'gh-pull-'))
  try {
    let pollCount = 0
    let extracted = 0
    const fetchImpl = async (url, init = {}) => {
      if (url.endsWith('/api/auth/login')) {
        return new Response(JSON.stringify({ token: 'jwt-pull' }), { status: 200 })
      }
      if (url.endsWith('/api/guanghe/bundle-jobs') && init.method === 'POST') {
        assert.equal(init.headers?.Authorization, 'Bearer jwt-pull')
        return new Response(JSON.stringify({ jobId: 'job-1', status: 'running' }), { status: 200 })
      }
      if (url.endsWith('/api/guanghe/bundle-jobs/job-1')) {
        pollCount++
        return new Response(JSON.stringify({
          jobId: 'job-1',
          status: pollCount >= 2 ? 'ready' : 'running',
          batchDate: '2026-12-29',
          total: 2
        }), { status: 200 })
      }
      if (url.endsWith('/api/guanghe/bundle-jobs/job-1/file')) {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('PK-fake-zip'))
            controller.close()
          }
        })
        return new Response(stream, { status: 200 })
      }
      throw new Error(`unexpected url ${url}`)
    }

    const extractZip = async (_zipPath, destDir) => {
      extracted++
      const skuDir = path.join(destDir, '松木消毒液')
      await mkdir(skuDir, { recursive: true })
      await writeFile(path.join(skuDir, '01_demo.mp4'), 'video')
    }

    const client = createManonClient({
      baseUrl: 'https://gh.example.com',
      username: 'admin',
      password: 'secret',
      fetchImpl,
      extractZip,
      pollIntervalMs: 5
    })

    const first = await client.pullBundle({ date: '2026-12-29', rootDir: dir })
    assert.equal(first.ok, true)
    assert.equal(first.skipped, false)
    assert.equal(extracted, 1)

    const second = await client.pullBundle({ date: '2026-12-29', rootDir: dir })
    assert.equal(second.ok, true)
    assert.equal(second.skipped, true)
    assert.equal(extracted, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
