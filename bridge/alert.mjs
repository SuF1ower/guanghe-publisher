export async function alert(log, event, url = process.env.ALERT_WEBHOOK_URL) {
  await log({ event: 'ALERT', reason: event })
  if (!url) return
  try {
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ msg_type: 'text', content: { text: '光合桥异常 ' + event } })
    })
    if (!response.ok) throw new Error()
  } catch {
    await log({ event: 'ALERT_FAILED' })
  }
}
