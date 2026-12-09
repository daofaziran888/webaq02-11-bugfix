import type { EntryRow } from '@/data/types'
import { listRows } from '@/data/local-store'
import {
  findVoucher,
  issueVoucher,
  readVouchers,
  updateVoucher,
} from '@/data/leveling-vouchers'
import type { LevelingVoucher, VoucherPoint, VoucherState } from '@/data/leveling-vouchers'
import { effectiveControlByPointNo } from './control'

export const MODULE = 'leveling'
export const ENTITY = '水准观测'
export const NAME = '水准观测'
export const OPERATION_TERM = "记录观测"
export const FIELDS = ["起点号", "终点号", "高差值", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["起点号", "终点号", "高差值"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"记录观测": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

/* ------------------------------------------------------------------ */
/* 观测凭据                                                            */
/* ------------------------------------------------------------------ */

function toVoucherPoint(row: EntryRow): VoucherPoint {
  return {
    点号: String(row['点号']),
    控制点记录ID: Number(row.id),
    登记编号: String(row['登记编号'] ?? ''),
    状态: String(row.status),
    X坐标: String(row['X坐标'] ?? ''),
    Y坐标: String(row['Y坐标'] ?? ''),
  }
}

/** 观测区段：起终点点号；同一点号时用来源记录号区分，保证可核对 */
export function segmentLabel(start: VoucherPoint, end: VoucherPoint): string {
  const same = start.点号 === end.点号
  return `${start.点号}${same ? `#${start.控制点记录ID}` : ''} → ${end.点号}${same ? `#${end.控制点记录ID}` : ''}`
}

/** 凭据采用的起点/终点控制点（已签认替代点时取替代点） */
export function voucherPoints(voucher: LevelingVoucher): { start: VoucherPoint; end: VoucherPoint } {
  return {
    start: voucher.替代点?.起点 ?? voucher.起点控制点,
    end: voucher.替代点?.终点 ?? voucher.终点控制点,
  }
}

/** 凭据能否在此刻实际用于平差：待复核不能先做，已办结已完成 */
export function voucherCanAdjust(voucher: LevelingVoucher): boolean {
  return voucher.状态 === '有效' || voucher.状态 === '替代点已签认'
}

function coordOf(point: VoucherPoint): { x: number; y: number } | null {
  const x = parseFloat(point.X坐标)
  const y = parseFloat(point.Y坐标)
  if (isNaN(x) || isNaN(y)) return null
  return { x, y }
}

/** 凭据的平面距离核对值：只用凭据固化的坐标算，控制点撤回后不再变成别处的 10.000m */
export function voucherDistance(voucher: LevelingVoucher): number | null {
  const { start, end } = voucherPoints(voucher)
  const a = coordOf(start)
  const b = coordOf(end)
  if (!a || !b) return null
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2)
}

export type VoucherCheck = {
  voucher: LevelingVoucher
  actual: { start: VoucherPoint; end: VoucherPoint }
  distance: number | null
  canAdjust: boolean
  /** 重测录入与原凭据的起终点或读数不一致，本轮不能按原凭据执行 */
  retestMismatch: boolean
}

/** 平差经办按水准观测读取凭据：点号、区段、当时读数与实际能否执行 */
export function voucherCheck(levelingId: number): VoucherCheck | null {
  const voucher = findVoucher(levelingId)
  if (!voucher) return null
  const row = listRows('leveling').find((item) => Number(item.id) === levelingId)
  const actual = voucherPoints(voucher)
  const retestMismatch = !!row && (
    String(row['起点号']) !== voucher.起点号 ||
    String(row['终点号']) !== voucher.终点号 ||
    String(row['高差值']) !== voucher.高差值
  )
  return {
    voucher,
    actual,
    distance: voucherDistance(voucher),
    canAdjust: voucherCanAdjust(voucher) && !retestMismatch,
    retestMismatch,
  }
}

/* ------------------------------------------------------------------ */
/* 记录观测：签发凭据                                                    */
/* ------------------------------------------------------------------ */

export type LevelingObservationResult =
  | { ok: true; voucher: LevelingVoucher; message: string }
  | { ok: false; message: string }

/**
 * 记录观测前的控制点检查：起终点都必须由当前有效（已确认）的控制点记录支撑。
 * 同一份已撤回的控制点不会被当作有效点；重测录入同号点需另行签认一条新记录。
 */
export function checkObservationPoints(startNo: string, endNo: string): { ok: true } | { ok: false; message: string } {
  if (!effectiveControlByPointNo(startNo)) {
    return { ok: false, message: `起点号 ${startNo} 没有有效的控制点记录（已撤回记录不能作为有效点）` }
  }
  if (!effectiveControlByPointNo(endNo)) {
    return { ok: false, message: `终点号 ${endNo} 没有有效的控制点记录（已撤回记录不能作为有效点）` }
  }
  return { ok: true }
}

/**
 * 「记录观测」把本次采用的起终点控制点、观测区段与读数签成一条凭据。
 * 已有凭据的观测（包括已办结的）不再重签：重测录入同号点不会替换已办结观测的基础。
 */
export function recordObservation(id: number): LevelingObservationResult {
  const row = listRows('leveling').find((item) => Number(item.id) === id)
  if (!row) return { ok: false, message: `没有找到编号为 ${id} 的水准观测` }

  const existing = findVoucher(id)
  if (existing) {
    if (existing.状态 === '已办结') {
      return { ok: false, message: `水准观测 ${existing.登记编号} 已办结平差，重测不能替换已办结的观测基础` }
    }
    return { ok: false, message: `水准观测 ${existing.登记编号} 已有观测凭据，重测请按原单继续办理` }
  }

  const startNo = String(row['起点号'])
  const endNo = String(row['终点号'])
  const checked = checkObservationPoints(startNo, endNo)
  if (!checked.ok) return checked

  const start = effectiveControlByPointNo(startNo)
  const end = effectiveControlByPointNo(endNo)
  if (!start || !end) return { ok: false, message: `起终点控制点缺失，无法记录观测` }

  const startPoint = toVoucherPoint(start)
  const endPoint = toVoucherPoint(end)
  const issued = issueVoucher({
    水准观测ID: id,
    登记编号: String(row['登记编号'] ?? ''),
    起点号: startNo,
    终点号: endNo,
    高差值: String(row['高差值'] ?? ''),
    观测区段: segmentLabel(startPoint, endPoint),
    记录时间: new Date().toISOString(),
    起点控制点: startPoint,
    终点控制点: endPoint,
    状态: '有效',
    替代点: null,
    复核说明: '',
    平差: null,
  })
  if (!issued) return { ok: false, message: `水准观测已有观测凭据，重测请按原单继续办理` }
  return { ok: true, voucher: issued, message: `已完成记录观测，观测凭据：${issued.观测区段}` }
}

/* ------------------------------------------------------------------ */
/* 控制点撤回与在途水准确认的冲突                                        */
/* ------------------------------------------------------------------ */

function isRecordEffective(recordId: number): boolean {
  return listRows('control').some((row) => Number(row.id) === Number(recordId) && row.status === '已确认')
}

function resolveReplacement(point: VoucherPoint | undefined, excludeId: number): VoucherPoint | null {
  // 已签认过的替代点自身必须仍是有效记录，且不能指回被撤回的那条
  if (!point) return null
  const record = listRows('control').find((row) =>
    Number(row.id) === Number(point.控制点记录ID) &&
    row.status === '已确认' &&
    Number(row.id) !== Number(excludeId),
  )
  return record ? toVoucherPoint(record) : null
}

/**
 * 对账入口：按当前控制点记录表重算所有凭据。
 * 另一个页面撤回控制点后，本页刷新列表时调用它就能看到「待复核」等新流转，
 * 不需要等谁再点一次撤回。
 */
export function reconcileVouchers(): LevelingVoucher[] {
  return syncVouchersAfterControlChange()
}

/**
 * 控制点退回后重算所有未办结的水准凭据：
 * - 原点被撤回且没有签认过替代点 → 「待复核」，只能留下可继续办理的原单，平差不得先做；
 * - 原点被撤回但替代点已签认且仍有效 → 「替代点已签认」，平差可立即执行本轮；
 * - 原点仍有效 → 保持原状态。
 * 已办结的凭据只追加复核说明，状态与平差留档不改，重测也不会替换它。
 */
export function syncVouchersAfterControlChange(): LevelingVoucher[] {
  const touched: LevelingVoucher[] = []

  for (const snapshot of readVouchers()) {
    // 用最新落盘的版本：同一批里其他凭据的签认可能刚改过
    const voucher = findVoucher(snapshot.水准观测ID) ?? snapshot
    const startRef = voucher.起点控制点
    const endRef = voucher.终点控制点
    // 只按当前有效性判断，不按「被改动过」判断：否则把已生效的替代点记录
    // 当成新撤回，同号两点会被一起判成失效，刚签认的替代点反被覆盖回待复核。
    const startHit = !isRecordEffective(startRef.控制点记录ID)
    const endHit = !isRecordEffective(endRef.控制点记录ID)
    if (!startHit && !endHit) continue

    if (voucher.状态 === '已办结') {
      // 已办结按凭据实际采用的点位存档：签认过替代点的一端不再引用被撤回的记录。
      const used = voucherPoints(voucher)
      const usedRetired = [
        isRecordEffective(used.start.控制点记录ID) ? '' : used.start.点号,
        isRecordEffective(used.end.控制点记录ID) ? '' : used.end.点号,
      ].filter(Boolean).join('、')
      if (!usedRetired) continue
      const note = `控制点 ${usedRetired} 于观测办结后退回，原凭据留档，平差结果不随之改写`
      if (note !== voucher.复核说明) {
        const updated = updateVoucher(voucher.id, { 复核说明: note })
        if (updated) touched.push(updated)
      }
      continue
    }

    const startSub = startHit ? resolveReplacement(voucher.替代点?.起点, startRef.控制点记录ID) : null
    const endSub = endHit ? resolveReplacement(voucher.替代点?.终点, endRef.控制点记录ID) : null

    // 同一记录同时支撑起终点时只报一次，避免「C4、C4」重复
    const sameRef = startRef.控制点记录ID === endRef.控制点记录ID
    const startLost = startHit || (sameRef && endHit)
    const endLost = endHit || (sameRef && startHit)
    const retired = [...new Set([startLost ? startRef.点号 : '', endLost ? endRef.点号 : ''].filter(Boolean))].join('、')
    const substituted = [
      ...new Set([
        startLost ? startSub?.点号 : '',
        endLost ? (sameRef ? startSub?.点号 : endSub?.点号) : '',
      ].filter(Boolean)),
    ].join('、')

    let nextState: VoucherState
    let note: string
    if (startLost && !startSub) {
      nextState = '待复核'
      note = `起点 ${startRef.点号} 已被撤回，是否采用替代控制点待经办核对，本轮平差暂不执行`
    } else if (endLost && !(sameRef ? startSub : endSub)) {
      nextState = '待复核'
      note = `终点 ${endRef.点号} 已被撤回，是否采用替代控制点待经办核对，本轮平差暂不执行`
    } else if (startHit || endHit) {
      nextState = '替代点已签认'
      note = `原点 ${retired} 已被撤回，经签认的替代点 ${substituted} 适用于本次观测，平差可立即执行本轮`
    } else {
      nextState = '有效'
      note = ''
    }

    // 替换选择以最新签认为准：被打中的一端用签认的替代点，另一端用原参数；
    // 没被打中的一端若恰好在同一记录上重复使用，用另一端签认的替代点（同号不同记录）。
    const sameRecord = startRef.控制点记录ID === endRef.控制点记录ID
    const startChoice: VoucherPoint = startHit ? (startSub ?? startRef) : (sameRecord && endSub ? endSub : startRef)
    const endChoice: VoucherPoint = endHit ? (endSub ?? endRef) : (sameRecord && startSub ? startSub : endRef)
    const replacement: LevelingVoucher['替代点'] = startSub || endSub
      ? { ...(startChoice !== startRef ? { 起点: startChoice } : {}), ...(endChoice !== endRef ? { 终点: endChoice } : {}) }
      : null
    if (nextState === voucher.状态 && note === voucher.复核说明 && !replacement) continue
    const updated = updateVoucher(voucher.id, { 状态: nextState, 替代点: replacement, 复核说明: note })
    if (updated) touched.push(updated)
  }
  return touched
}

/**
 * 经办人签认一条替代控制点：必须是同点号、原记录之外、当前有效的控制点记录。
 * 签认后该凭据变为「替代点已签认」，平差可直接执行本轮；
 * 未签认的凭据保持「待复核」，只能留原单继续办理。
 *
 * 起终点同号时（如旧观测以 C4→C4），不能只换一端：同号的另一端也要换到新签认的记录，
 * 否则另一端仍指着已撤回的旧 C4。新记录由本次签认整体决定，只签一次。
 */
export function approveSubstitutePoint(
  levelingId: number,
  pointNo: string,
  _role: '起点' | '终点' = '起点',
): LevelingObservationResult {
  const voucher = findVoucher(levelingId)
  if (!voucher) return { ok: false, message: `水准观测 ${levelingId} 尚未签发观测凭据` }
  if (voucher.状态 === '已办结') {
    return { ok: false, message: `水准观测 ${voucher.登记编号} 已办结平差，不能再签认替代点` }
  }

  const sameRecord = voucher.起点控制点.控制点记录ID === voucher.终点控制点.控制点记录ID
  const original = _role === '起点' ? voucher.起点控制点 : voucher.终点控制点
  const record = listRows('control').find((row) =>
    String(row['点号']) === pointNo &&
    row.status === '已确认' &&
    Number(row.id) !== voucher.起点控制点.控制点记录ID &&
    Number(row.id) !== voucher.终点控制点.控制点记录ID,
  )
  if (!record) {
    return { ok: false, message: `点号 ${pointNo} 没有已签认且与原记录不同的控制点，不能作为 ${original.点号} 的替代点` }
  }

  const replacement = toVoucherPoint(record)
  // 起终点同号（含旧观测引用了同一份记录）整体改用新记录；不同号只替换被签认的那一端
  const nextReplacement: NonNullable<LevelingVoucher['替代点']> = sameRecord
    ? { 起点: replacement, 终点: replacement }
    : { ...(voucher.替代点 ?? {}), [_role]: replacement }
  const { start, end } = voucherPoints({ ...voucher, 替代点: nextReplacement })
  const updated = updateVoucher(voucher.id, {
    替代点: nextReplacement,
    状态: '替代点已签认',
    复核说明: `${original.点号}（记录 ${original.控制点记录ID}）由经签认的替代点 ${pointNo}（记录 ${record.id}）用于本次观测，平差可立即执行本轮`,
  })
  if (!updated) return { ok: false, message: `观测凭据更新失败` }
  return {
    ok: true,
    voucher: updated,
    message: `已签认替代点 ${pointNo}（记录 ${record.id}），观测区段 ${segmentLabel(start, end)}，平差可立即执行`,
  }
}

/* ------------------------------------------------------------------ */
/* 平差办结                                                            */
/* ------------------------------------------------------------------ */

/**
 * 平差经办执行本轮：只能从实际已受理且对本次适用的凭据取得点号、区段和读数。
 * 待复核、重测与原凭据不一致、或已办结的观测都不得再执行平差。
 */
export function markVoucherAdjusted(
  levelingId: number,
  calc: { id: number; 登记编号: string },
): LevelingObservationResult {
  const check = voucherCheck(levelingId)
  if (!check) return { ok: false, message: `水准观测 ${levelingId} 没有可复查的观测凭据，不能执行平差` }
  if (!check.canAdjust) {
    const reason = check.voucher.复核说明 || (check.retestMismatch ? '重测录入与原凭据不一致' : '控制点无效')
    return { ok: false, message: `观测凭据当前不可执行平差：${reason}` }
  }
  const { start, end } = check.actual
  const updated = updateVoucher(check.voucher.id, {
    状态: '已办结',
    平差: { 记录ID: calc.id, 登记编号: calc.登记编号, 执行时间: new Date().toISOString() },
  })
  if (!updated) return { ok: false, message: `观测凭据更新失败` }
  return {
    ok: true,
    voucher: updated,
    message: `平差已执行本轮：区段 ${segmentLabel(start, end)}，读数 ${check.voucher.高差值}，凭据 ${updated.登记编号}`,
  }
}

/* ------------------------------------------------------------------ */
/* 其它统计                                                            */
/* ------------------------------------------------------------------ */

import { planarDistance } from './control'

/** 计算单一水准段的高差闭合 */
export function singleClosureError(levelingId: number): number | null {
  const lev = listRows('leveling').find(r => Number(r.id) === levelingId)
  if (!lev) return null
  const h = parseFloat(String(lev['高差值']))
  if (isNaN(h)) return null
  const dist = planarDistance(String(lev['起点号']), String(lev['终点号']))
  if (dist === null) return null
  // 容许误差 = sqrt(距离km) * 40mm → 转为米
  const allowable = Math.sqrt(dist / 1000) * 0.04
  return Math.abs(h - allowable)
}

/** 批量计算水准观测累计高差 */
export function cumulativeHeightDiff(): { totalH: number; count: number; maxH: number; minH: number } {
  const rows = listRows('leveling')
  let totalH = 0
  let count = 0
  let maxH = -Infinity
  let minH = Infinity
  for (const r of rows) {
    const h = parseFloat(String(r['高差值']))
    if (!isNaN(h)) {
      totalH += h
      count++
      if (h > maxH) maxH = h
      if (h < minH) minH = h
    }
  }
  return { totalH, count, maxH: count > 0 ? maxH : 0, minH: count > 0 ? minH : 0 }
}

/** 判断水准线路是否闭环 */
export function isClosedLoop(levelingIds: number[]): boolean {
  if (levelingIds.length < 2) return false
  const rows = listRows('leveling').filter(r => levelingIds.includes(Number(r.id)))
  if (rows.length < 2) return false
  const startPts = new Set(rows.map(r => String(r['起点号'])))
  const endPts = new Set(rows.map(r => String(r['终点号'])))
  return [...startPts].some(pt => endPts.has(pt))
}

/** 控制点有效的水准观测 */
export function validControlLeveling(): EntryRow[] {
  const controls = listRows('control')
  const controlPts = new Set(controls.map(c => String(c['点号'])))
  return listRows('leveling').filter(r =>
    controlPts.has(String(r['起点号'])) && controlPts.has(String(r['终点号']))
  )
}
