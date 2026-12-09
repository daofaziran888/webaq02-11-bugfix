// @ts-nocheck
/**
 * 水准观测凭据与控制点撤回冲突的关键断言。
 * 用内存版 localStorage 模拟浏览器，覆盖记录观测、撤回对账、替代点签认与平差办结。
 */
import { beforeEach, describe, expect, it } from 'vitest'

import { allRows, saveRows } from '../data/local-store'
import { SEED_ROWS } from '../data/seed'
import { installBrowserShim, type MemoryStorage } from './dom-shim'
import * as leveling from '../domain/leveling'
import { flowControlLeveling, flowLevelingCalc } from '../domain/cross-module'

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function seed() {
  return clone(SEED_ROWS)
}

function controlRow(id, pointNo, x, y, status = '已确认', reg = `CONT-${id}`) {
  return {
    id,
    status,
    pending: status !== '已确认',
    abnormal: false,
    点号: pointNo,
    X坐标: String(x),
    Y坐标: String(y),
    登记编号: reg,
    负责人: `控制点记样例${id}`,
    生效版本: `控制点记样例${id}`,
    附注: `控制点记样例${id}`,
  }
}

function levelingRow(id, start, end, h, reg = `LEVE-${id}`) {
  return {
    id,
    status: '草稿',
    pending: true,
    abnormal: false,
    起点号: start,
    终点号: end,
    高差值: String(h),
    登记编号: reg,
    负责人: `水准观测样例${id}`,
    生效版本: `水准观测样例${id}`,
    附注: `水准观测样例${id}`,
  }
}

function useRows(rows) {
  globalThis.window = { localStorage: storage }
  globalThis.localStorage = storage
  // 清掉模块级缓存后重新写入
  saveRows('zone', rows.zone)
  for (const key of Object.keys(rows)) saveRows(key, rows[key])
}

let storage: MemoryStorage

beforeEach(() => {
  storage = installBrowserShim()
})

describe('水准观测凭据', () => {
  it('记录观测把当时的控制点与读数固化成凭据', () => {
    const rows = seed()
    rows.control = [
      controlRow(1, 'C3', 0, 0),
      controlRow(2, 'C4', 10, 0),
    ]
    rows.leveling = [levelingRow(1, 'C3', 'C4', 0.314)]
    useRows(rows)
    allRows()
    saveRows('control', rows.control)
    saveRows('leveling', rows.leveling)

    const result = leveling.recordObservation(1)
    expect(result.ok).toBe(true)
    expect(result.voucher.观测区段).toBe('C3 → C4')
    expect(result.voucher.高差值).toBe('0.314')
    expect(result.voucher.起点控制点.点号).toBe('C3')
    expect(result.voucher.终点控制点.点号).toBe('C4')
    expect(result.voucher.状态).toBe('有效')
    expect(leveling.voucherDistance(result.voucher)).toBeCloseTo(10, 6)
  })

  it('同一份已撤回的 C4 不能再支撑新的记录观测', () => {
    const rows = seed()
    rows.control = [
      { ...controlRow(1, 'C3', 0, 0), status: '已撤回', pending: false, abnormal: true },
      { ...controlRow(2, 'C4', 10, 0), status: '已撤回', pending: false, abnormal: true },
    ]
    rows.leveling = [levelingRow(1, 'C3', 'C4', 0.314)]
    useRows(rows)
    allRows()
    saveRows('control', rows.control)
    saveRows('leveling', rows.leveling)

    const result = leveling.recordObservation(1)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('没有有效的控制点记录')
  })

  it('撤回后重新打开仍保留原凭据，并把它标成待复核', () => {
    const rows = seed()
    rows.control = [controlRow(1, 'C3', 0, 0), controlRow(2, 'C4', 10, 0)]
    rows.leveling = [levelingRow(1, 'C3', 'C4', 0.314)]
    useRows(rows)
    allRows()
    saveRows('control', rows.control)
    saveRows('leveling', rows.leveling)

    expect(leveling.recordObservation(1).ok).toBe(true)

    const withdrawn = rows.control.map((row) =>
      row.点号 === 'C4' ? { ...row, status: '已撤回', pending: false, abnormal: true } : row,
    )
    saveRows('control', withdrawn)
    leveling.syncVouchersAfterControlChange()

    const check = leveling.voucherCheck(1)
    expect(check).not.toBeNull()
    expect(check.voucher.状态).toBe('待复核')
    expect(check.canAdjust).toBe(false)
    expect(check.voucher.观测区段).toBe('C3 → C4')
    expect(check.voucher.高差值).toBe('0.314')
    expect(check.distance).toBeCloseTo(10, 6)
  })

  it('重测同号记录不能替换已办结观测的观测基础', () => {
    const rows = seed()
    rows.control = [controlRow(1, 'C3', 0, 0), controlRow(2, 'C4', 10, 0)]
    rows.leveling = [levelingRow(1, 'C3', 'C4', 0.314)]
    useRows(rows)
    allRows()
    saveRows('control', rows.control)
    saveRows('leveling', rows.leveling)

    expect(leveling.recordObservation(1).ok).toBe(true)
    expect(leveling.markVoucherAdjusted(1, { id: 1, 登记编号: 'CALC-0001' }).ok).toBe(true)

    saveRows('control', [...rows.control, controlRow(3, 'C4', 5, 0)])
    const again = leveling.recordObservation(1)
    expect(again.ok).toBe(false)
    expect(again.message).toContain('已办结')

    const check = leveling.voucherCheck(1)
    expect(check.voucher.状态).toBe('已办结')
    expect(check.voucher.观测区段).toBe('C3 → C4')
    expect(check.voucher.平差.登记编号).toBe('CALC-0001')
  })

  it('签认替代点后即可执行本轮平差，并留下可复查的凭据', () => {
    const rows = seed()
    rows.control = [controlRow(1, 'C3', 0, 0), controlRow(2, 'C4', 10, 0)]
    rows.leveling = [levelingRow(1, 'C3', 'C4', 0.314)]
    useRows(rows)
    allRows()
    saveRows('control', rows.control)
    saveRows('leveling', rows.leveling)

    leveling.recordObservation(1)
    saveRows('control', [
      { ...controlRow(1, 'C3', 0, 0) },
      { ...controlRow(2, 'C4', 10, 0), status: '已撤回', pending: false, abnormal: true },
    ])
    leveling.syncVouchersAfterControlChange()
    expect(leveling.voucherCheck(1).canAdjust).toBe(false)

    saveRows('control', [
      controlRow(1, 'C3', 0, 0),
      { ...controlRow(2, 'C4', 10, 0), status: '已撤回', pending: false, abnormal: true },
      controlRow(3, 'C4', 4, 0),
    ])
    const approved = leveling.approveSubstitutePoint(1, 'C4', '终点')
    expect(approved.ok).toBe(true)
    expect(leveling.voucherCheck(1).canAdjust).toBe(true)

    const adjusted = leveling.markVoucherAdjusted(1, { id: 1, 登记编号: 'CALC-0001' })
    expect(adjusted.ok).toBe(true)
    expect(adjusted.voucher.状态).toBe('已办结')
    expect(adjusted.voucher.平差.登记编号).toBe('CALC-0001')
    // 凭据保留当时读数与签认后的点位，可继续复查
    expect(adjusted.voucher.高差值).toBe('0.314')
    expect(adjusted.voucher.起点控制点.点号).toBe('C3')
    expect(adjusted.voucher.替代点.终点.控制点记录ID).toBe(3)
  })

  it('平差只从已受理且适用的凭据取得点号、区段与读数', () => {
    const rows = seed()
    rows.control = [controlRow(1, 'C3', 0, 0), controlRow(2, 'C4', 10, 0)]
    rows.leveling = [levelingRow(1, 'C3', 'C4', 0.314, 'LEVE-0001')]
    rows.calc = [
      {
        id: 1,
        status: '草稿',
        pending: true,
        abnormal: false,
        项目编号: 'CALC-0001',
        平差方法: '条件平差',
        闭合精度: '0.010',
        登记编号: 'CALC-0001',
        负责人: '平差计算样例1',
        生效版本: '平差计算样例1',
        附注: '平差计算样例1',
      },
    ]
    useRows(rows)
    allRows()
    saveRows('control', rows.control)
    saveRows('leveling', rows.leveling)
    saveRows('calc', rows.calc)

    leveling.recordObservation(1)
    saveRows('control', [
      { ...controlRow(1, 'C3', 0, 0) },
      { ...controlRow(2, 'C4', 10, 0), status: '已撤回', pending: false, abnormal: true },
    ])
    leveling.syncVouchersAfterControlChange()

    const pendingFlow = flowLevelingCalc(rows.calc)
    expect(pendingFlow[0].status).toBe('pending')
    expect(pendingFlow[0].summary).toContain('待复核')

    const controlFlow = flowControlLeveling(rows.leveling)
    expect(controlFlow[0].status).toBe('pending')
    expect(controlFlow[0].summary).toContain('C3 → C4')
    expect(controlFlow[0].summary).toContain('0.314')
  })
})
