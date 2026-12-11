import type { EntryRow } from '@/data/types'

// 两栖调查补访凭据与配工队列的本地领域规则。
export const TICKET_KEY = 'revisit'
export const TASK_KEY = 'revisitTask'
export const AUDIT_KEY = 'revisitAudit'

export const AUTHORIZATION = '岸边+水下'
export const SHORE = '岸边'
export const UNDERWATER = '水下'
export const WHOLE = '整塘'

export const TICKET_STATUS = {
  waiting: '待领取',
  dispatching: '办理中',
  review: '待核',
  closed: '已结案',
  failed: '派工失败',
  conflicted: '冲突待核',
  voided: '已撤回',
} as const

export const ACTIVE_TICKET_STATUSES = [
  TICKET_STATUS.waiting,
  TICKET_STATUS.dispatching,
  TICKET_STATUS.review,
  TICKET_STATUS.failed,
  TICKET_STATUS.conflicted,
]

export const TICKET_FIELDS = [
  '凭据编号',
  '调查水体',
  '调查日期',
  '授权范围',
  '领取组',
  '领取时间',
  '岸边核验',
  '关联编号',
  '水下任务',
  '任务编号',
  '办理方式',
  '办理说明',
  '冲突说明',
]

const UNCHECKED_NOTE = /(未完成|没有完成|没完成|未能完成|未检查|没有检查|无法检查|看不到|未观测|没有观测|未调查|没有调查|安全原因|安全)/

export type Coverage = {
  records: EntryRow[]
  shore?: EntryRow
  underwater?: EntryRow
  /** 现场报告覆盖了整塘（含明确填零的整塘记录）。 */
  whole?: EntryRow
  /** 整塘但水下未检查，只能证明岸边，不能按零遇见结案。 */
  uncheckedWhole?: EntryRow
  /** 同日同水体已有明确整塘零遇见，补访不能再派工。 */
  zeroConflict?: EntryRow
  missing: string[]
  complete: boolean
}

export function today(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

export function rowDate(row: EntryRow, fallback = today()): string {
  return String(row['调查日期'] ?? '').trim() || fallback
}

export function rowSegment(row: EntryRow): string {
  return String(row['调查段'] ?? '').trim() || WHOLE
}

export function rowNumber(row: EntryRow): string {
  return String(row['登记编号'] ?? '').trim()
}

export function isUncheckedNote(row: EntryRow): boolean {
  return UNCHECKED_NOTE.test(String(row['附注'] ?? ''))
}

/** 一条现场记录实际覆盖的调查段；整塘但注明水下未检查的，只算岸边。 */
export function effectiveSegments(row: EntryRow): string[] {
  const segment = rowSegment(row)
  if (segment.includes(WHOLE)) {
    // 整塘报告必须明确表示两段都到过才算完整；写明水下未完成或水下未检查的只算岸边。
    const unchecked = isUncheckedNote(row) || hasUnderwaterGap(row)
    return unchecked ? [SHORE] : [SHORE, UNDERWATER]
  }
  const segments: string[] = []
  if (segment.includes(SHORE)) segments.push(SHORE)
  if (segment.includes(UNDERWATER)) segments.push(UNDERWATER)
  return segments.length ? segments : [SHORE, UNDERWATER]
}

/** 整塘报告里若写明水下未检查、仅岸边或水下缺项，就不能当水下已实访。 */
function hasUnderwaterGap(row: EntryRow): boolean {
  const note = String(row['附注'] ?? '')
  return /水下.{0,8}(未|没|无|缺|待|暂缓)/.test(note) ||
    /(仅|只).{0,4}岸边|岸边.{0,4}(仅|只)/.test(note)
}

export function isZero(row: EntryRow): boolean {
  return String(row['数量统计'] ?? '').trim() === '0'
}

export function sameWaterDate(row: EntryRow, water: string, date: string): boolean {
  return String(row['调查水体'] ?? '').trim() === water.trim() && rowDate(row) === date
}

/** 汇总同水体同日期的覆盖情况；撤回的记录不计入实访。 */
export function coverageFor(rows: EntryRow[], water: string, date: string): Coverage {
  const records = rows.filter(
    (row) => sameWaterDate(row, water, date) && String(row.status) !== '已撤回',
  )
  let shore: EntryRow | undefined
  let underwater: EntryRow | undefined
  let whole: EntryRow | undefined
  let uncheckedWhole: EntryRow | undefined
  let zeroConflict: EntryRow | undefined

  for (const row of records) {
    const segments = effectiveSegments(row)
    const isWhole = segments.includes(SHORE) && segments.includes(UNDERWATER)
    const segment = rowSegment(row)
    if (segment.includes(WHOLE)) {
      if (isWhole) {
        whole = whole ?? row
        if (isZero(row)) zeroConflict = zeroConflict ?? row
      } else if (isUncheckedNote(row)) {
        uncheckedWhole = uncheckedWhole ?? row
      }
    }
    if (segments.includes(SHORE)) shore = shore ?? row
    if (segments.includes(UNDERWATER)) underwater = underwater ?? row
  }

  const missing: string[] = []
  if (!shore) missing.push(SHORE)
  if (!underwater && !zeroConflict) missing.push(UNDERWATER)

  return {
    records,
    shore,
    underwater,
    whole,
    uncheckedWhole,
    zeroConflict,
    missing,
    complete: Boolean(shore && (underwater || zeroConflict)),
  }
}

export function ticketNumber(date: string, sequence: number): string {
  return `BF-${date.replace(/-/g, '')}-${String(sequence).padStart(3, '0')}`
}

export function isActiveTicket(row: EntryRow): boolean {
  return ACTIVE_TICKET_STATUSES.includes(String(row.status) as never)
}
