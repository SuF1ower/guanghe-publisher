const steps = ['IDLE', 'UPLOADING', 'WAITING_UPLOAD', 'FILLING_FORM',
  'APPLYING_ALL', 'PUBLISHING', 'BATCH_DONE', 'ALL_DONE']
export const STATE = Object.freeze(Object.fromEntries(
  [...steps, 'PAUSED_CAPTCHA', 'ERROR'].map(name => [name, name])
))

export class QueueState {
  state = STATE.IDLE
  pausedFromState = null
  manualPause = false

  get blocked() {
    return this.manualPause || this.state === STATE.PAUSED_CAPTCHA
  }

  captcha(visible) {
    if (visible && steps.slice(1, -1).includes(this.state)) {
      this.pausedFromState = this.state
      this.state = STATE.PAUSED_CAPTCHA
    } else if (!visible && this.pausedFromState) {
      this.state = this.pausedFromState
      this.pausedFromState = null
    }
  }

  advance(next) {
    if (next === STATE.ERROR) {
      this.pausedFromState = null
      this.manualPause = false
    } else if (this.blocked || !steps.includes(this.state) || !next ||
      !(steps[steps.indexOf(this.state) + 1] === next ||
      (this.state === STATE.BATCH_DONE && next === STATE.UPLOADING))) {
      throw new Error(`无效状态切换 ${this.state} → ${next}`)
    }
    this.state = next
  }
}
