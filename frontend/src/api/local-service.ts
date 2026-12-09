import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, listRows, resetRows, saveRows } from '@/data/local-store'
import { findVoucher } from '@/data/leveling-vouchers'
import type { ActionResult, EntryRow, ModuleMeta, OverviewResult, PageResult } from '@/data/types'
// 水准领域是水准/控制点/平差几个页面的核心依赖，静态引入；
// 其余领域只在各自页面用，跨模块分析按需加载。
import * as leveling from '@/domain/leveling'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

/** 平差列表的凭据汇总：本轮能否实际执行，引用了哪些区段与读数 */
function withCalcVoucherStatus(rows: EntryRow[]): EntryRow[] {
  return rows.map((calc) => {
    const prefix = String(calc['项目编号']).replace('CALC-', 'LEVE-')
    const held = listRows('leveling').filter((row) => String(row['登记编号']).includes(prefix))
    const checks = held.map((row) => ({ row, check: leveling.voucherCheck(Number(row.id)) }))
    const ready = checks.filter((item) => item.check?.canAdjust)
    const review = checks.filter((item) =>
      item.check && item.check.voucher.状态 !== '已办结' && !item.check.canAdjust,
    )
    const done = checks.filter((item) => item.check?.voucher.状态 === '已办结')

    const state = review.length ? '待复核'
      : ready.length ? '本轮可执行平差'
        : done.length ? '已办结' : '无已受理凭据'
    const detail = checks.length
      ? checks.map((item) => item.check
        ? `${item.check.voucher.登记编号} ${item.check.voucher.观测区段} 读数 ${item.check.voucher.高差值}（${item.check.voucher.状态}）`
        : `${item.row['登记编号']} 未签发凭据`).join('；')
      : '未关联水准观测'
    return { ...calc, 凭据状态: state, 观测凭据: detail }
  })
}

/** 水准观测列表带上观测凭据状态：经办人不用展开引算记录也能看出本轮能否办理 */
function withVoucherStatus(key: string, rows: EntryRow[]): EntryRow[] {
  if (key === 'calc') return withCalcVoucherStatus(rows)
  if (key !== 'leveling') return rows
  return rows.map((row) => {
    const voucher = findVoucher(Number(row.id))
    if (!voucher) return row
    const check = leveling.voucherCheck(Number(row.id))
    const distance = check?.distance
    const verdict = voucher.状态 === '已办结'
      ? '已办结留档，本轮不再重复执行'
      : check?.canAdjust ? '本轮可执行平差' : '本轮不可执行平差'
    return {
      ...row,
      凭据状态: voucher.状态,
      观测凭据: [
        `凭据 ${voucher.登记编号}`,
        `区段 ${voucher.观测区段}`,
        distance == null ? '坐标不可核' : `平面距离 ${distance.toFixed(3)}m`,
        `读数 ${voucher.高差值}`,
        verdict,
        voucher.复核说明,
      ].filter(Boolean).join('｜'),
    }
  })
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  if (key === 'leveling' || key === 'calc') leveling.reconcileVouchers()
  const matched = withVoucherStatus(key, filterRows(listRows(key), filters))
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const missing = meta.fields.slice(0, 3).filter((field) => !values[field]?.trim())
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])
  return { ok: true, message: `${meta.entity}已登记` }
}

export function runAction(
  key: string,
  id: number,
  action: string,
  detail: { pointNo?: string; role?: '起点' | '终点' } = {},
): ActionResult {
  const meta = moduleMeta(key)
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }

  if (key === 'leveling' && action === '签认替代点') {
    const result = leveling.approveSubstitutePoint(id, detail.pointNo?.trim() ?? '', detail.role ?? '起点')
    return result.ok ? { ok: true, message: result.message } : { ok: false, message: result.message }
  }

  const target = meta.actionTargets[action]
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }

  // 记录观测先按规定核验控制点并签发凭据，核验不过就不改状态，原单保持可继续办理
  const observation = key === 'leveling' && action === '记录观测'
    ? leveling.recordObservation(id)
    : null
  if (observation && !observation.ok) {
    return { ok: false, message: observation.message }
  }

  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    if (!link || listRows(hold.source).some(row => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const updated: EntryRow = {
    ...rows[index],
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)

  const extra = followUp(key, action, updated)
  if (extra.error) return { ok: false, message: extra.error }
  const note = observation?.ok ? `；${observation.message}` : extra.note ? `；${extra.note}` : ''
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」${note}` }
}

/** 平差经办执行本轮：由凭据决定哪些观测实际可参与，而不是由新旧录入文本决定 */
export function executeAdjustment(key: string, id: number): ActionResult {
  if (key !== 'calc') {
    return { ok: false, message: '只有平差计算可以执行本轮平差' }
  }
  const rows = listRows('calc')
  const calc = rows.find((row) => Number(row.id) === id)
  if (!calc) return { ok: false, message: `没有找到编号为 ${id} 的平差计算` }

  const prefix = String(calc['项目编号']).replace('CALC-', 'LEVE-')
  const held = listRows('leveling').filter((row) => String(row['登记编号']).includes(prefix))
  const checks = held.map((row) => ({ row, check: leveling.voucherCheck(Number(row.id)) }))
  const adjustable = checks.filter((item) => item.check?.canAdjust).map((item) => item.row)
  // 已办结的不再参与新一轮；待复核或有重测偏差的必须先留下原单
  const blocked = checks.filter((item) => item.check && item.check.voucher.状态 !== '已办结' && !item.check.canAdjust)

  if (!adjustable.length) {
    return {
      ok: false,
      message: blocked.length
        ? `本轮不能执行：${blocked.length} 条水准观测待复核（${blocked.map((item) => String(item.row['登记编号'])).join('；')}），只能先继续办理原单`
        : `平差 ${calc['项目编号']} 没有已受理的水准观测凭据`,
    }
  }
  if (blocked.length) {
    return {
      ok: false,
      message: `本轮不能执行：还有 ${blocked.length} 条水准观测待复核，需经办先核对替代点`,
    }
  }

  const adjusted: string[] = []
  for (const row of adjustable) {
    const result = leveling.markVoucherAdjusted(Number(row.id), {
      id: Number(calc.id),
      登记编号: String(calc['项目编号']),
    })
    if (!result.ok) {
      return { ok: false, message: `观测 ${row['登记编号']} 不能执行平差：${result.message}` }
    }
    adjusted.push(result.voucher.观测区段)
  }
  return {
    ok: true,
    message: `平差已执行本轮：${adjusted.length} 条凭据（${adjusted.join('；')}），已办结留档`,
  }
}

/** 水准观测凭据详情：点号、区段、当时读数与能否执行平差 */
export function levelingVoucherDetail(levelingId: number): PageResult['items'] {
  const row = listRows('leveling').find((item) => Number(item.id) === levelingId)
  if (!row) return []
  const check = leveling.voucherCheck(levelingId)
  if (!check) {
    return [{ ...row, 凭据状态: '未签发', 观测凭据: '尚未记录观测，无可复查凭据' }]
  }
  const { start, end } = check.actual
  return [{
    ...row,
    凭据状态: check.voucher.状态,
    观测凭据: [
      `凭据 ${check.voucher.登记编号}`,
      `区段 ${check.voucher.观测区段}`,
      `起点 ${start.点号}#${start.控制点记录ID}（记录 ${start.登记编号}）`,
      `终点 ${end.点号}#${end.控制点记录ID}（记录 ${end.登记编号}）`,
      check.distance === null ? '坐标不可核' : `平面距离 ${check.distance.toFixed(3)}m`,
      `读数 ${check.voucher.高差值}`,
      check.voucher.状态 === '已办结'
        ? `已办结留档${check.voucher.平差 ? `（平差 ${check.voucher.平差.登记编号}）` : ''}`
        : check.canAdjust ? '本轮可执行平差' : '本轮不可执行平差',
      check.voucher.复核说明,
    ].filter(Boolean).join('｜'),
  }]
}

/**
 * 动作落盘后的跨模块收尾。
 * 水准「记录观测」必须由已受理的有效控制点签发观测凭据；
 * 控制点退回要与在途水准确认对账，把不能继续的凭据转成待复核，能继续的留原单。
 */
function followUp(key: string, action: string, row: EntryRow): { error?: string; note?: string } {
  if (key === 'leveling') return {}

  if (key === 'control' && action === '撤回记录') {
    const touched = leveling.syncVouchersAfterControlChange()
    if (touched.length) {
      const review = touched.filter((voucher) => voucher.状态 === '待复核').length
      return {
        note: review
          ? `${review} 条在途水准确认转为待复核，平差本轮不执行，可按原单继续办理`
          : `${touched.length} 条在途水准确认已按签认的替代点更新，平差可立即执行本轮`,
      }
    }
  }
  return {}
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  for (const row of filterRows(listRows(key), filters)) {
    lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
  }
  return { filename: `${meta.key}.csv`, content: `\uFEFF${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}
