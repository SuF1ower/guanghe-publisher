export const DEFAULTS = Object.freeze({
  maxBatchSize: 30, claim: '内容无需标注', autoPublish: false,
  productMode: 'recommend_first', productWaitMs: 60000, uploadFailDebounceMs: 5000,
  dateFilter: '', stepMin: 800, stepMax: 1500, batchDelay: 5000,
  bridgeUrl: 'http://127.0.0.1:17891', bridgeEnabled: false
})

export const PRODUCT_MODES = Object.freeze({
  RECOMMEND_FIRST: 'recommend_first',
  MATCH_FOLDER: 'match_folder'
})

export const APPLY_ALL_TARGET_STATES = Object.freeze({
  shortTitle: false, title: false, topics: true, itemsShops: true,
  contentSource: true, onlineTime: false, coverUser: false
})

export const MSG = Object.freeze({
  WORK_SYNC_POST: 'WORK_SYNC_POST',
  BRIDGE_STATUS: 'BRIDGE_STATUS', BRIDGE_TOGGLE: 'BRIDGE_TOGGLE',
  BRIDGE_RUN_BATCH: 'BRIDGE_RUN_BATCH', BRIDGE_FETCH_FILE: 'BRIDGE_FETCH_FILE',
  BRIDGE_COLLECT_WORKS: 'BRIDGE_COLLECT_WORKS', BRIDGE_STOP: 'BRIDGE_STOP',
  BRIDGE_REPORT: 'BRIDGE_REPORT',
  START: 'start', CHECK: 'check', STATUS: 'status', CAPTCHA: 'captcha',
  VERIFY: 'verify', DONE: 'done', ERROR: 'error', NOTIFY: 'notify',
  PUBLISH_IDS: 'publish_ids'
})

export const CREATOR = 'https://creator.guanghe.taobao.com'
export const WORKSPACE = '/page/workspace/tb'
export const BATCH = '/page/unify/creation-tool/batch-publish'
export const isWorkspace = path => path === WORKSPACE || path === WORKSPACE + '/'

export const SEL = Object.freeze({
  upload: '.next-upload-inner input[type="file"][multiple]',
  frame: 'iframe.publish-content--Cl3CtTGD',
  row: '.batchListWrap .batchItemWrap',
  name: '.batchItemTitle',
  status: '.batchItemStatus',
  apply: '.batchOpeation .batchApply',
  title: 'input[placeholder="加个标题让内容更吸引人"]',
  titleTag: '[class*="title-input--titleTag"]',
  topic: '.hashTag-recommend-item',
  card: '[class*="item-v2--productList"] [class*="item-v2--card"]',
  trigger: '[class*="item-v2--items-trigger"]',
  attached: '[class*="item-v2--list-item"][data-id]',
  claim: '[class*="publish-button--claim"] .next-radio-wrapper',
  publish: '.batch-button-area button.next-btn-primary',
  dialog: '.next-overlay-wrapper.opened .next-dialog[role="dialog"]',
  box: 'input.next-checkbox-input',
  confirm: 'button[data-autolog^="key=batch_apply_confirm"]',
  footer: '.next-dialog-footer .next-btn-primary',
  success: '.next-message-success, [role="alert"], .next-dialog-body, [class*="publish-success"]'
})
