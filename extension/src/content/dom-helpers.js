export const sleep = (min, max = min) =>
  new Promise(resolve => setTimeout(resolve, min + Math.random() * (max - min)))

export function visible(el) {
  return !!el?.getClientRects().length &&
    el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true,
      checkOpacity: true, checkVisibilityCSS: true }) !== false
}

export function detectCaptchaChallenge(doc) {
  const badges = 'baxia-dialog, [id*="baxia-dialog"], [class*="baxia-dialog"], ' +
    '#nc_1_n1z, .nc_wrapper, iframe[src*="punish"], iframe[id*="punish"], iframe[name*="punish"]'
  if ([...doc.querySelectorAll(badges)].some(visible)) return true
  const dialogs = '[role="dialog"], dialog, .next-dialog, [class*="modal"], [class*="captcha"], [class*="dialog"]'
  return [...doc.querySelectorAll(dialogs)].some(el =>
    visible(el) && /请拖动下方滑块还原拼图|滑动左侧滑块完成上方拼图/.test(el.innerText))
}

// The gate can wait indefinitely for a person. Only active polling consumes the timeout.
export async function waitUntil(read, gate, label, timeout = 30000) {
  for (let remaining = timeout; remaining > 0; remaining -= 300) {
    await gate()
    const result = read()
    if (result) return result
    await sleep(300)
  }
  throw new Error('等待超时：' + label)
}

export function waitForSelector(selector, gate, root = document, timeout) {
  return waitUntil(() => root.querySelector(selector), gate, selector, timeout)
}

export function safeClick(el) {
  if (!visible(el) || el.disabled || el.closest('[aria-disabled="true"], .next-disabled')) {
    throw new Error('目标不可点击，请检查表单或上传状态')
  }
  el.click()
}

export function setReactInputValue(input, value) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  setter.call(input, value)
  for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true }))
}

export function injectFilesToInput(input, files) {
  if (!input.isConnected || input.disabled || !files.length) throw new Error('上传控件不可用')
  const transfer = new DataTransfer()
  for (const file of files) transfer.items.add(file)
  input.files = transfer.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
}
