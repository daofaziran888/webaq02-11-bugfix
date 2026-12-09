/**
 * 水准观测与平差之间的观测凭据。
 *
 * 水准观测「记录观测」时，把当时采用的起终点控制点、观测区段和读数固化下来，
 * 形成一条可复查的凭据。凭据一经签发即保留，控制点后来被撤回也不会消失：
 * 平差经办据此核对采用的是哪个点、哪一段、当时读数。
 *
 * 数据落在 localStorage 的独立键里，与业务列表同生命周期：刷新、重开都还在。
 */

export const VOUCHER_KEY = 'survey-field-desk:leveling-vouchers'

/** 凭据里记录的一个控制点引用（点号 + 当时的坐标与来源记录） */
export type VoucherPoint = {
  点号: string
  控制点记录ID: number
  登记编号: string
  状态: string
  X坐标: string
  Y坐标: string
}

/** 凭据状态：决定本轮平差能否实际执行 */
export type VoucherState =
  | '有效'          // 起终点控制点均仍为已确认，可直接用于平差
  | '待复核'        // 原点被撤回，是否采用替代点交由经办人核对，暂不可用于平差
  | '替代点已签认'  // 原点已被撤回，但本凭据已记录经签认的适用替代点，可直接用于平差
  | '已办结'        // 该观测已执行过平差，凭据留档，不再被重新录入替换

export type LevelingVoucher = {
  id: number
  水准观测ID: number
  登记编号: string
  起点号: string
  终点号: string
  高差值: string
  观测区段: string
  记录时间: string
  起点控制点: VoucherPoint
  终点控制点: VoucherPoint
  状态: VoucherState
  替代点: { 起点?: VoucherPoint; 终点?: VoucherPoint } | null
  复核说明: string
  平差: { 记录ID: number; 登记编号: string; 执行时间: string } | null
}

type VoucherStore = {
  vouchers: LevelingVoucher[]
  seq: number
}

const EMPTY: VoucherStore = { vouchers: [], seq: 0 }

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function read(): VoucherStore {
  if (typeof window === 'undefined' || !window.localStorage) return clone(EMPTY)
  const raw = window.localStorage.getItem(VOUCHER_KEY)
  if (!raw) return clone(EMPTY)
  try {
    const parsed = JSON.parse(raw) as Partial<VoucherStore>
    return {
      vouchers: Array.isArray(parsed.vouchers) ? parsed.vouchers : [],
      seq: Number(parsed.seq) || 0,
    }
  } catch {
    return clone(EMPTY)
  }
}

function write(store: VoucherStore): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(VOUCHER_KEY, JSON.stringify(store))
  }
}

/** 只读快照：每次重新读 localStorage，两个页面各自办理也能看到对方落下的凭据 */
export function readVouchers(): LevelingVoucher[] {
  return read().vouchers.map((voucher) => clone(voucher))
}

export function findVoucher(levelingId: number): LevelingVoucher | null {
  const found = read().vouchers.find((voucher) => voucher.水准观测ID === levelingId)
  return found ? clone(found) : null
}

function nextId(store: VoucherStore): number {
  store.seq = Math.max(store.seq, ...store.vouchers.map((v) => v.id), 0) + 1
  return store.seq
}

/** 签发凭据：同一水准观测只保留一条凭据，已有凭据的观测不允许重签 */
export function issueVoucher(voucher: Omit<LevelingVoucher, 'id'>): LevelingVoucher | null {
  const store = read()
  if (store.vouchers.some((existing) => existing.水准观测ID === voucher.水准观测ID)) {
    return null
  }
  const created: LevelingVoucher = { id: nextId(store), ...clone(voucher) }
  store.vouchers.push(created)
  write(store)
  return clone(created)
}

/** 更新凭据状态（撤回冲突时改流转、签认替代点、平差办结） */
export function updateVoucher(
  id: number,
  patch: Partial<Pick<LevelingVoucher, '状态' | '替代点' | '复核说明' | '平差'>>,
): LevelingVoucher | null {
  const store = read()
  const index = store.vouchers.findIndex((voucher) => voucher.id === id)
  if (index < 0) return null
  store.vouchers[index] = { ...store.vouchers[index], ...clone(patch) }
  write(store)
  return clone(store.vouchers[index])
}

