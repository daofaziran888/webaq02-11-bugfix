import type { EntryRow } from './types'

// 示例数据：首次打开时播种，之后浏览器里的改动优先，重置才会回到这份。
// 三个样例行（草稿 / 待确认 / 已确认）的文本取同一套样例名，按模块表统一生成，
// 既保留可读的示例，又不为每个字段重复一份字面量。
const STATUSES = ['草稿', '待确认', '已确认']
const DATES = ['2026-09-01', '2026-09-02', '2026-09-03']

/** label=样例名，code=登记编号样式，date=作业日期，sat=卫星数量 */
type ValueKind = 'label' | 'code' | 'date' | 'sat'

type SampleSpec = {
  key: string
  code: string
  label: string
  /** 与模块字段表的前三个业务字段顺序一致 */
  values: [ValueKind, ValueKind, ValueKind]
  fields: [string, string, string]
}

const SPECS: SampleSpec[] = [
  { key: 'zone', code: 'ZONE', label: '测区登记', values: ['label', 'label', 'date'], fields: ['测区名称', '坐标范围', '作业日期'] },
  { key: 'control', code: 'CONT', label: '控制点记', values: ['label', 'label', 'label'], fields: ['点号', 'X坐标', 'Y坐标'] },
  { key: 'leveling', code: 'LEVE', label: '水准观测', values: ['label', 'label', 'label'], fields: ['起点号', '终点号', '高差值'] },
  { key: 'traverse', code: 'TRAV', label: '导线记录', values: ['code', 'label', 'label'], fields: ['测站编号', '前视点', '水平角'] },
  { key: 'detail', code: 'DETA', label: '碎部点记', values: ['label', 'label', 'label'], fields: ['点号', '地物名称', '连接关系'] },
  { key: 'sketch', code: 'SKET', label: '外业草图', values: ['code', 'label', 'label'], fields: ['图幅编号', '草图名称', '绘制人员'] },
  { key: 'gnss', code: 'GNSS', label: '卫星定位', values: ['label', 'sat', 'label'], fields: ['点号', '卫星数量', '定位精度'] },
  { key: 'photo', code: 'PHOT', label: '实地拍照', values: ['code', 'label', 'label'], fields: ['照片编号', '拍摄对象', '拍摄方位'] },
  { key: 'instrument', code: 'INST', label: '仪器台账', values: ['code', 'date', 'label'], fields: ['仪器编号', '检定日期', '精度等级'] },
  { key: 'monument', code: 'MONU', label: '标石记录', values: ['label', 'label', 'date'], fields: ['点号', '标石类型', '埋设日期'] },
  { key: 'transform', code: 'TRAN', label: '坐标转换', values: ['label', 'label', 'label'], fields: ['源坐标系', '目标系', '转换参数'] },
  { key: 'boundary', code: 'BOUN', label: '界址记录', values: ['label', 'label', 'label'], fields: ['界址点号', '相邻宗地', '边长距离'] },
  { key: 'review', code: 'REVI', label: '内业审查', values: ['code', 'label', 'label'], fields: ['图幅编号', '审查结论', '审查人员'] },
  { key: 'report', code: 'REPO', label: '测绘报告', values: ['label', 'date', 'label'], fields: ['项目名称', '完成日期', '提交单位'] },
  { key: 'archive', code: 'ARCH', label: '成果归档', values: ['code', 'date', 'date'], fields: ['档案编号', '归档日期', '保管期限'] },
  { key: 'calc', code: 'CALC', label: '平差计算', values: ['code', 'label', 'label'], fields: ['项目编号', '平差方法', '闭合精度'] },
  { key: 'metadata', code: 'META', label: '元数据录', values: ['code', 'label', 'label'], fields: ['项目编号', '采用基准', '比例尺'] },
  { key: 'handover', code: 'HAND', label: '外业交接', values: ['label', 'label', 'label'], fields: ['交出人员', '接手人员', '交接区域'] },
]

function valueOf(kind: ValueKind, spec: SampleSpec, index: number): string | number {
  const n = index + 1
  if (kind === 'code') return `${spec.code}-000${n}`
  if (kind === 'date') return DATES[index]
  if (kind === 'sat') return 10 * n
  return `${spec.label}样例${n}`
}

function buildRows(): Record<string, EntryRow[]> {
  const rows: Record<string, EntryRow[]> = {}
  for (const spec of SPECS) {
    const [a, b, c] = spec.fields
    const sample = `${spec.label}样例`
    rows[spec.key] = STATUSES.map((status, index) => {
      const n = index + 1
      return {
        id: n,
        status,
        pending: status !== '已确认',
        abnormal: status === '待确认',
        [a]: valueOf(spec.values[0], spec, index),
        [b]: valueOf(spec.values[1], spec, index),
        [c]: valueOf(spec.values[2], spec, index),
        登记编号: `${spec.code}-000${n}`,
        负责人: `${sample}${n}`,
        生效版本: `${sample}${n}`,
        附注: `${sample}${n}`,
      }
    })
  }
  return rows
}

export const SEED_ROWS: Record<string, EntryRow[]> = buildRows()
