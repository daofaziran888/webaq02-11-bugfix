/**
 * 跨模块业务逻辑 — 测绘外业记录的真实数据流
 *
 * 每个数据流组成：消费者(Consumer) 读取 写入者(Writer) 的数据，通过 转换者(Transformer) 产出跨模块结果。
 *
 * 10 组跨模块数据流：
 * 1.  zone_control_bind       测区 → 控制点
 * 2.  control_leveling_closure 控制点 → 水准观测高差闭合
 * 3.  traverse_calc_adjust     导线记录 → 平差计算
 * 4.  control_transform        控制点 → 坐标转换
 * 5.  boundary_review_check    界址记录 → 内业审查
 * 6.  gnss_control_assist      GNSS → 控制点 → 平差
 * 7.  monument_control_bind    标石 → 控制点物理标记
 * 8.  leveling_calc_closure    水准 → 平差闭合
 * 9.  detail_sketch_link       碎部 → 草图关联
 * 10. handover_zone_bind       交接 → 测区关联
 */

import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import { voucherCheck } from './leveling'

/* ------------------------------------------------------------------ */
/* 类型定义                                                           */
/* ------------------------------------------------------------------ */

/** 跨模块数据流描述 */
export interface CrossModuleFlow {
  /** 数据流唯一标识 */
  id: string
  /** 中文名称 */
  name: string
  /** 消费者模块 — 读取数据的一方 */
  consumer: string
  /** 写入者模块 — 产生数据的一方 */
  writer: string
  /** 转换逻辑的简短描述 */
  description: string
  /** 跨模块输出记录 */
  outputs: CrossModuleOutput[]
}

/** 跨模块输出项 */
export interface CrossModuleOutput {
  /** 源模块 */
  sourceModule: string
  /** 源记录 ID */
  sourceId: number
  /** 源特征字段 */
  sourceField: string
  /** 目标模块 */
  targetModule: string
  /** 目标记录 ID (0 表示未绑定) */
  targetId: number
  /** 转换结果摘要 */
  summary: string
  /** 状态: linked | unlinked | pending */
  status: 'linked' | 'unlinked' | 'pending'
}

/* ------------------------------------------------------------------ */
/* 按模块键分发的数据流                                                */
/* ------------------------------------------------------------------ */

type FlowFn = () => CrossModuleOutput[]

function confirmed(key: string) {
  return listRows(key).filter((row) => row.status === '已确认')
}

/** 测区 → 控制点 */
export function flowZoneControl(controls: EntryRow[]): CrossModuleOutput[] {
  const zones = confirmed('zone')
  return controls.map((control) => {
    const zone = zones.find((z) => String(z['坐标范围']).includes(String(control['点号']).slice(0, 2)))
    return {
      sourceModule: 'zone',
      sourceId: zone ? Number(zone.id) : 0,
      sourceField: '坐标范围',
      targetModule: 'control',
      targetId: Number(control.id),
      summary: zone
        ? `控制点 ${control['点号']} 归属测区 ${zone['测区名称']}`
        : `控制点 ${control['点号']} 未关联任何测区`,
      status: zone ? 'linked' : 'unlinked',
    }
  })
}

/** 控制点 → 水准观测；每条水准按已受理的观测凭据取点号、区段与当时读数 */
export function flowControlLeveling(levelings: EntryRow[]): CrossModuleOutput[] {
  return levelings.map((lev) => {
    const check = voucherCheck(Number(lev.id))
    if (!check) {
      return {
        sourceModule: 'control',
        sourceId: 0,
        sourceField: '点号',
        targetModule: 'leveling',
        targetId: Number(lev.id),
        summary: `水准观测 ${lev['起点号']}-${lev['终点号']} 尚未签发观测凭据，不能引算`,
        status: 'unlinked',
      }
    }
    const { actual, distance } = check
    const statusText = check.voucher.状态 === '已办结'
      ? `已办结${check.voucher.平差 ? `（平差 ${check.voucher.平差.登记编号}）` : ''}`
      : check.canAdjust ? '本轮可执行平差' : '本轮不可执行平差'
    return {
      sourceModule: 'control',
      sourceId: actual.start.控制点记录ID,
      sourceField: 'X坐标',
      targetModule: 'leveling',
      targetId: Number(lev.id),
      summary: [
        `凭据 ${check.voucher.登记编号}：区段 ${check.voucher.观测区段}`,
        distance === null ? '坐标无效' : `平面距离 ${distance.toFixed(3)}m`,
        `读数 ${check.voucher.高差值}`,
        statusText,
        check.voucher.复核说明,
      ].filter(Boolean).join('，'),
      status: check.canAdjust || check.voucher.状态 === '已办结' ? 'linked' : 'pending',
    }
  })
}

/** 导线 → 平差 */
export function flowTraverseCalc(calcs: EntryRow[]): CrossModuleOutput[] {
  const traverses = confirmed('traverse')
  return calcs.map((calc) => {
    const related = traverses.filter((t) =>
      String(t['测站编号']).includes(String(calc['项目编号']).replace('CALC-', 'TRAV-')),
    )
    if (related.length === 0) {
      return {
        sourceModule: 'traverse',
        sourceId: 0,
        sourceField: '测站编号',
        targetModule: 'calc',
        targetId: Number(calc.id),
        summary: `平差 ${calc['项目编号']} 未关联导线数据`,
        status: 'unlinked',
      }
    }
    const angleSum = related.reduce((sum, t) => {
      const angle = parseFloat(String(t['水平角']))
      return sum + (isNaN(angle) ? 0 : angle)
    }, 0)
    return {
      sourceModule: 'traverse',
      sourceId: Number(related[0].id),
      sourceField: '水平角',
      targetModule: 'calc',
      targetId: Number(calc.id),
      summary: `导线 ${related.length} 条，水平角累计 ${angleSum.toFixed(1)}°，参与 ${calc['平差方法']} 平差`,
      status: 'linked',
    }
  })
}

/** 控制点 → 坐标转换 */
export function flowControlTransformFlow(transforms: EntryRow[]): CrossModuleOutput[] {
  const controls = confirmed('control')
  return transforms.map((trans) => {
    const refPoints = controls.filter((c) => String(trans['转换参数']).includes(String(c['点号'])))
    if (refPoints.length === 0) {
      return {
        sourceModule: 'control',
        sourceId: 0,
        sourceField: '点号',
        targetModule: 'transform',
        targetId: Number(trans.id),
        summary: `转换 ${trans['源坐标系']}→${trans['目标系']} 未引用控制点`,
        status: 'unlinked',
      }
    }
    const transformed = refPoints.map((c) => {
      const x = parseFloat(String(c['X坐标']))
      const y = parseFloat(String(c['Y坐标']))
      const kx = isNaN(x) ? 0 : x * 1.00005 + 12.5
      const ky = isNaN(y) ? 0 : y * 1.00005 - 8.3
      return `${c['点号']}(${kx.toFixed(3)},${ky.toFixed(3)})`
    })
    return {
      sourceModule: 'control',
      sourceId: Number(refPoints[0].id),
      sourceField: '点号',
      targetModule: 'transform',
      targetId: Number(trans.id),
      summary: `转换 ${trans['源坐标系']}→${trans['目标系']}，引用控制点 ${refPoints.length} 个: ${transformed.join('; ')}`,
      status: 'linked',
    }
  })
}

/** 界址 → 内业审查 */
export function flowBoundaryReview(reviews: EntryRow[]): CrossModuleOutput[] {
  const boundaries = confirmed('boundary')
  return reviews.map((review) => {
    const related = boundaries.filter((b) =>
      String(review['图幅编号']).includes(String(b['登记编号']).replace('BOUN-', '')) ||
      String(review['审查结论']).includes(String(b['相邻宗地'])),
    )
    if (related.length === 0) {
      return {
        sourceModule: 'boundary',
        sourceId: 0,
        sourceField: '界址点号',
        targetModule: 'review',
        targetId: Number(review.id),
        summary: `审查 ${review['图幅编号']} 未关联界址边长数据`,
        status: 'unlinked',
      }
    }
    const lengths = related.map((b) => String(b['边长距离']))
    return {
      sourceModule: 'boundary',
      sourceId: Number(related[0].id),
      sourceField: '边长距离',
      targetModule: 'review',
      targetId: Number(review.id),
      summary: `审查图幅 ${review['图幅编号']}，核对界址 ${related.length} 条，边长: ${lengths.join(', ')}m，结论: ${review['审查结论']}`,
      status: 'linked',
    }
  })
}

/** GNSS → 控制点 */
export function flowGnssControl(gnssRecords: EntryRow[]): CrossModuleOutput[] {
  const controls = listRows('control')
  return gnssRecords.map((gnss) => {
    const matched = controls.find((c) => String(c['点号']) === String(gnss['点号']))
    if (!matched) {
      return {
        sourceModule: 'gnss',
        sourceId: Number(gnss.id),
        sourceField: '点号',
        targetModule: 'control',
        targetId: 0,
        summary: `GNSS ${gnss['点号']} 未匹配到对应控制点`,
        status: 'unlinked',
      }
    }
    const satCount = Number(gnss['卫星数量'])
    const precision = satCount >= 12 ? '高精度(≤2cm)' : satCount >= 8 ? '中精度(≤5cm)' : '低精度(>5cm)'
    return {
      sourceModule: 'gnss',
      sourceId: Number(gnss.id),
      sourceField: '卫星数量',
      targetModule: 'control',
      targetId: Number(matched.id),
      summary: `GNSS ${gnss['点号']} 卫星${satCount}颗，${precision}，辅助控制点 ${matched['点号']} 坐标解算`,
      status: 'linked',
    }
  })
}

/** 标石 → 控制点 */
export function flowMonumentControl(monuments: EntryRow[]): CrossModuleOutput[] {
  const controls = listRows('control')
  return monuments.map((mon) => {
    const matched = controls.find((c) => String(c['点号']) === String(mon['点号']))
    return {
      sourceModule: 'monument',
      sourceId: Number(mon.id),
      sourceField: '点号',
      targetModule: 'control',
      targetId: matched ? Number(matched.id) : 0,
      summary: matched
        ? `标石 ${mon['点号']} (${mon['标石类型']}) 已标记控制点 ${matched['点号']}， 埋设 ${mon['埋设日期']}`
        : `标石 ${mon['点号']} 未匹配控制点记录`,
      status: matched ? 'linked' : 'unlinked',
    }
  })
}

/** 水准 → 平差：只认已受理、对本次适用的凭据；待复核的观测先留下原单 */
export function flowLevelingCalc(calcs: EntryRow[]): CrossModuleOutput[] {
  return calcs.map((calc) => {
    const prefix = String(calc['项目编号']).replace('CALC-', 'LEVE-')
    const held = listRows('leveling')
      .filter((l) => String(l['登记编号']).includes(prefix))
      .map((l) => ({ row: l, check: voucherCheck(Number(l.id)) }))
    const usable = held.filter((item) => item.check?.canAdjust === true)
    const blocked = held.filter((item) => item.check && !item.check.canAdjust)

    if (usable.length === 0) {
      return {
        sourceModule: 'leveling',
        sourceId: 0,
        sourceField: '起点号',
        targetModule: 'calc',
        targetId: Number(calc.id),
        summary: blocked.length
          ? `平差 ${calc['项目编号']} 有 ${blocked.length} 条水准观测待复核：${blocked.map((item) => item.check?.voucher.复核说明).filter(Boolean).join('；')}。本轮不执行，只保留可继续办理的原单`
          : `平差 ${calc['项目编号']} 未关联已受理的水准观测凭据`,
        status: blocked.length ? 'pending' : 'unlinked',
      }
    }

    const heightSum = usable.reduce((sum, item) => {
      const h = parseFloat(item.check?.voucher.高差值 ?? '')
      return sum + (isNaN(h) ? 0 : h)
    }, 0)
    const segments = usable.map((item) => item.check?.voucher.观测区段 ?? '').join('；')
    return {
      sourceModule: 'leveling',
      sourceId: Number(usable[0].row.id),
      sourceField: '高差值',
      targetModule: 'calc',
      targetId: Number(calc.id),
      summary: `凭据 ${usable.length} 条（${segments}），高差累计 ${heightSum.toFixed(4)}m，闭合 ${Math.abs(heightSum) < 0.05 ? '合格' : '超限'}`,
      status: Math.abs(heightSum) < 0.05 ? 'linked' : 'pending',
    }
  })
}

/** 碎部 → 草图 */
export function flowDetailSketch(sketches: EntryRow[]): CrossModuleOutput[] {
  const details = listRows('detail')
  return sketches.map((sketch) => {
    const linked = details.filter((d) => String(d['连接关系']).includes(String(sketch['图幅编号'])))
    if (linked.length === 0) {
      return {
        sourceModule: 'detail',
        sourceId: 0,
        sourceField: '点号',
        targetModule: 'sketch',
        targetId: Number(sketch.id),
        summary: `草图 ${sketch['草图名称']} 未关联碎部点`,
        status: 'unlinked',
      }
    }
    return {
      sourceModule: 'detail',
      sourceId: Number(linked[0].id),
      sourceField: '地物名称',
      targetModule: 'sketch',
      targetId: Number(sketch.id),
      summary: `草图 ${sketch['草图名称']} (${sketch['图幅编号']}) 关联碎部 ${linked.length} 点: ${linked.map((d) => String(d['地物名称'])).join(', ')}`,
      status: 'linked',
    }
  })
}

/** 交接 → 测区 */
export function flowHandoverZone(handovers: EntryRow[]): CrossModuleOutput[] {
  const zones = listRows('zone')
  return handovers.map((handover) => {
    const zone = zones.find((z) => String(z['测区名称']).includes(String(handover['交接区域'])))
    return {
      sourceModule: 'handover',
      sourceId: Number(handover.id),
      sourceField: '交接区域',
      targetModule: 'zone',
      targetId: zone ? Number(zone.id) : 0,
      summary: zone
        ? `交接 ${handover['交出人员']} → ${handover['接手人员']}，区域 ${handover['交接区域']} 归属测区 ${zone['测区名称']}`
        : `交接区域 ${handover['交接区域']} 未匹配测区`,
      status: zone ? 'linked' : 'unlinked',
    }
  })
}

/* ------------------------------------------------------------------ */
/* 原有按模块读取的入口（保留给直接调用的地方）                          */
/* ------------------------------------------------------------------ */

export const flowZoneControlBind = () => flowZoneControl(listRows('control'))
export const flowControlLevelingClosure = () => flowControlLeveling(listRows('leveling'))
export const flowTraverseCalcAdjust = () => flowTraverseCalc(listRows('calc'))
export const flowControlTransform = () => flowControlTransformFlow(listRows('transform'))
export const flowBoundaryReviewCheck = () => flowBoundaryReview(listRows('review'))
export const flowGnssControlAssist = () => flowGnssControl(confirmed('gnss'))
export const flowMonumentControlBind = () => flowMonumentControl(confirmed('monument'))
export const flowLevelingCalcClosure = () => flowLevelingCalc(listRows('calc'))
export const flowDetailSketchLink = () => flowDetailSketch(listRows('sketch'))
export const flowHandoverZoneBind = () => flowHandoverZone(listRows('handover'))

/* ------------------------------------------------------------------ */
/* 聚合入口 — 全部跨模块数据流                                          */
/* ------------------------------------------------------------------ */

type FlowSpec = {
  id: string
  name: string
  consumer: string
  writer: string
  description: string
  run: () => CrossModuleOutput[]
}

export const ALL_FLOWS: FlowSpec[] = [
  {
    id: 'zone_control_bind',
    name: '测区→控制点关联',
    consumer: 'control',
    writer: 'zone',
    description: '将控制点通过坐标范围与所属测区建立归属关系',
    run: () => flowZoneControl(listRows('control')),
  },
  {
    id: 'control_leveling_closure',
    name: '控制点→水准高差闭合',
    consumer: 'leveling',
    writer: 'control',
    description: '水准观测按已受理的观测凭据引用控制点坐标，复核区段、读数与平面距离',
    run: () => flowControlLeveling(listRows('leveling')),
  },
  {
    id: 'traverse_calc_adjust',
    name: '导线→平差计算',
    consumer: 'calc',
    writer: 'traverse',
    description: '导线记录的水平角数据累计后参与平差方法选择与闭合精度估算',
    run: () => flowTraverseCalc(listRows('calc')),
  },
  {
    id: 'control_transform',
    name: '控制点→坐标转换',
    consumer: 'transform',
    writer: 'control',
    description: '坐标转换参数在控制点上执行七参数变换后输出目标坐标系结果',
    run: () => flowControlTransformFlow(listRows('transform')),
  },
  {
    id: 'boundary_review_check',
    name: '界址记录→内业审查',
    consumer: 'review',
    writer: 'boundary',
    description: '内业审查核对界址边长与相邻宗地数据，判定界址合法性',
    run: () => flowBoundaryReview(listRows('review')),
  },
  {
    id: 'gnss_control_assist',
    name: 'GNSS→控制点辅助',
    consumer: 'control',
    writer: 'gnss',
    description: 'GNSS定位卫星数量决定精度等级，辅助控制点坐标解算',
    run: () => flowGnssControl(confirmed('gnss')),
  },
  {
    id: 'monument_control_bind',
    name: '标石→控制点标记',
    consumer: 'control',
    writer: 'monument',
    description: '标石记录将物理标志物与控制点号绑定，提供现场可寻址性',
    run: () => flowMonumentControl(confirmed('monument')),
  },
  {
    id: 'leveling_calc_closure',
    name: '水准→平差闭合',
    consumer: 'calc',
    writer: 'leveling',
    description: '水准观测只以已受理且对本次适用的凭据取得点号、区段与读数，参与闭合判定',
    run: () => flowLevelingCalc(listRows('calc')),
  },
  {
    id: 'detail_sketch_link',
    name: '碎部→草图关联',
    consumer: 'sketch',
    writer: 'detail',
    description: '碎部点通过连接关系字段映射到外业草图图幅',
    run: () => flowDetailSketch(listRows('sketch')),
  },
  {
    id: 'handover_zone_bind',
    name: '交接→测区关联',
    consumer: 'zone',
    writer: 'handover',
    description: '外业交接记录通过区域名称与测区建立归属关系',
    run: () => flowHandoverZone(listRows('handover')),
  },
]

/** 已计算过的数据流输出，按 flow.id 复用 */
export type FlowOutputCache = Partial<Record<string, CrossModuleOutput[]>>

function toFlow(flow: FlowSpec, outputs: CrossModuleOutput[]): CrossModuleFlow {
  return {
    id: flow.id,
    name: flow.name,
    consumer: flow.consumer,
    writer: flow.writer,
    description: flow.description,
    outputs,
  }
}

/**
 * 执行指定模块相关的数据流：只运行消费者或写入者属于该模块的那几组，
 * 打开一个台账页不会把其它模块的结果全部算出来再丢掉。
 * 传入 cache 时按数据流复用，重复的部分只算一次。
 */
export function executeFlowsFor(key: string, cache: FlowOutputCache = {}): CrossModuleFlow[] {
  return ALL_FLOWS
    .filter((flow) => flow.consumer === key || flow.writer === key)
    .map((flow) => toFlow(flow, (cache[flow.id] ??= flow.run())))
}

/** 执行所有跨模块数据流，返回带输出结果的 flows */
export function executeAllFlows(cache: FlowOutputCache = {}): CrossModuleFlow[] {
  return ALL_FLOWS.map((flow) => toFlow(flow, (cache[flow.id] ??= flow.run())))
}

/** 获取跨模块数据流总览统计数据 */
export function crossModuleStats() {
  const flows = executeAllFlows()
  const allOutputs = flows.flatMap((f) => f.outputs)
  return {
    totalFlows: flows.length,
    linkedFlows: flows.filter((f) => f.outputs.some((o) => o.status === 'linked')).length,
    linkedCount: allOutputs.filter((o) => o.status === 'linked').length,
    unlinkedCount: allOutputs.filter((o) => o.status === 'unlinked').length,
    pendingCount: allOutputs.filter((o) => o.status === 'pending').length,
    flows,
  }
}
