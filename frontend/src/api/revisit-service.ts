import { listRows, saveRows } from '@/data/local-store'
import type { ActionResult, EntryRow, PageResult } from '@/data/types'
import * as amphibianDomain from '@/domain/amphibian'
import {
  ACTIVE_TICKET_STATUSES,
  AUDIT_KEY,
  AUTHORIZATION,
  SHORE,
  TICKET_FIELDS,
  TICKET_KEY,
  TICKET_STATUS,
  UNDERWATER,
  WHOLE,
  coverageFor,
  isActiveTicket,
  isZero,
  rowDate,
  rowNumber,
  rowSegment,
  ticketNumber,
  today,
} from '@/domain/revisit'

function nextId(rows: EntryRow[]): number {
  return Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
}

function ticketSequence(rows: EntryRow[], date: string): number {
  const prefix = `BF-${date.replace(/-/g, '')}`
  const used = rows
    .map((row) => String(row['凭据编号'] ?? ''))
    .filter((value) => value.startsWith(prefix))
    .map((value) => Number(value.slice(prefix.length + 1)) || 0)
  return Math.max(0, ...used) + 1
}

function writeTickets(rows: EntryRow[]): void {
  saveRows(TICKET_KEY, rows)
}

function audit(ticket: EntryRow, event: string, scope: string, owed: string, detail: string): void {
  const rows = listRows(AUDIT_KEY)
  const entry: EntryRow = {
    id: nextId(rows),
    status: String(ticket.status),
    pending: isActiveTicket(ticket),
    abnormal: false,
    '凭据编号': ticket['凭据编号'] ?? '',
    '调查水体': ticket['调查水体'] ?? '',
    '调查日期': ticket['调查日期'] ?? '',
    '事件': event,
    '实办范围': scope,
    '仍欠实访': owed,
    '说明': detail,
    '领取组': ticket['领取组'] ?? '',
    '记录时间': new Date().toISOString().slice(0, 19).replace('T', ' '),
  }
  saveRows(AUDIT_KEY, [...rows, entry])
}

function publicTicket(ticket: EntryRow): EntryRow {
  return { ...ticket }
}

export function listRevisitTickets(): PageResult {
  const order = [TICKET_STATUS.waiting, TICKET_STATUS.failed, TICKET_STATUS.dispatching, TICKET_STATUS.review, TICKET_STATUS.conflicted]
  const rank = (row: EntryRow) => {
    const index = order.indexOf(String(row.status) as never)
    return index < 0 ? order.length : index
  }
  const rows = listRows(TICKET_KEY)
    .slice()
    .sort((left, right) => rank(left) - rank(right) || Number(right.id) - Number(left.id))
    .map(publicTicket)
  return { items: rows, total: rows.length, page: 1, size: rows.length }
}

export function listRevisitAudit(): PageResult {
  const rows = listRows(AUDIT_KEY)
  return { items: rows, total: rows.length, page: 1, size: rows.length }
}

export type WaterQueryResult = PageResult & {
  water: string
  date: string
  hasRecords: boolean
  coverage: ReturnType<typeof coverageFor>
}

/** 按调查水体与日期核对现场材料；缺记录不等于零遇见。 */
export function queryWaterBody(water: string, date = today()): WaterQueryResult {
  const trimmed = water.trim()
  const day = date.trim() || today()
  const coverage = coverageFor(listRows(amphibianDomain.MODULE), trimmed, day)
  return {
    water: trimmed,
    date: day,
    items: coverage.records,
    total: coverage.records.length,
    page: 1,
    size: coverage.records.length,
    hasRecords: coverage.records.length > 0,
    coverage,
  }
}

export function amphibianTicketSummary(water: string, date = today()): EntryRow[] {
  return listRows(TICKET_KEY).filter(
    (ticket) =>
      String(ticket['调查水体'] ?? '').trim() === water.trim() &&
      String(ticket['调查日期'] ?? '') === (date.trim() || today()) &&
      isActiveTicket(ticket),
  )
}

/** 值班员为一个确实未访的水体申请补访凭据；凭据只对这一次水体与日期有效。 */
export function requestAmphibianRevisit(water: string, date = today()): ActionResult {
  const trimmed = water.trim()
  const day = date.trim() || today()
  if (!trimmed) {
    return { ok: false, message: '请先填写调查水体，再申请补访凭据' }
  }
  const coverage = coverageFor(listRows(amphibianDomain.MODULE), trimmed, day)
  if (coverage.complete) {
    const proof = coverage.zeroConflict ?? coverage.underwater
    return {
      ok: false,
      message: `${trimmed} 在 ${day} 已有实访记录${proof ? `（${rowNumber(proof)}）` : ''}，无需补访`,
    }
  }
  const existing = amphibianTicketSummary(trimmed, day)
  if (existing.length) {
    return {
      ok: true,
      message: `补访凭据 ${existing[0]['凭据编号']} 已存在，仍欠${coverage.missing.join('、')}，请按同一编号办理`,
    }
  }
  const rows = listRows(TICKET_KEY)
  const sequence = ticketSequence(rows, day)
  const key = ticketNumber(day, sequence)
  const shoreProof = coverage.shore
  const ticket: EntryRow = {
    id: nextId(rows),
    status: TICKET_STATUS.waiting,
    pending: true,
    abnormal: false,
    '凭据编号': key,
    '调查水体': trimmed,
    '调查日期': day,
    '授权范围': AUTHORIZATION,
    '领取组': '',
    '领取时间': '',
    '岸边核验': shoreProof
      ? `已证实原组岸边结论（原编号 ${rowNumber(shoreProof)}）`
      : '未见岸边原始报告',
    '关联编号': coverage.records.map(rowNumber).filter(Boolean).join('、') || '—',
    '水下任务': shoreProof ? '欠水下实访' : '欠整塘实访',
    '任务编号': '',
    '办理方式': '人工补访',
    '办理说明': `缺${coverage.missing.join('、')}现场材料，可凭本凭据补访`,
    '冲突说明': '',
    '实办范围': '',
    '仍欠实访': coverage.missing.join('、'),
    '核发判断': shoreProof ? '先签岸边结论，只发水下任务' : '整塘结案继续待核',
  }
  writeTickets([...rows, ticket])
  audit(ticket, '申请补访', '尚未派工', coverage.missing.join('、'), '凭据已生成，等待领取')
  return {
    ok: true,
    message: `已生成补访凭据 ${key}（${trimmed} · ${day}），授权范围${AUTHORIZATION}，仍欠${coverage.missing.join('、')}`,
  }
}

function updateTicket(id: number, patch: Partial<EntryRow>): EntryRow | null {
  const rows = listRows(TICKET_KEY)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) return null
  const updated: EntryRow = { ...rows[index], ...patch } as EntryRow
  const next = [...rows]
  next[index] = updated
  writeTickets(next)
  return updated
}

function conflictMessage(ticket: EntryRow, proof: EntryRow): string {
  return `原组 ${rowNumber(proof) || '现场记录'} 已提交 ${rowSegment(proof)} 零遇见，补访凭据 ${ticket['凭据编号']} 不再派工，已标记冲突待核`
}

/**
 * 栖息地评估领取补访凭据。
 * 有岸边原始报告时只派仍欠的水下实访，岸边不再重复派人；
 * 没有岸边报告时按整塘处理并继续待核，不能直接用空数据结案。
 */
export function claimRevisitTicket(id: number, group: string): ActionResult {
  const rows = listRows(TICKET_KEY)
  const ticket = rows.find((row) => Number(row.id) === id)
  if (!ticket) {
    return { ok: false, message: `没有找到编号为 ${id} 的补访凭据` }
  }
  if (String(ticket.status) === TICKET_STATUS.conflicted) {
    return {
      ok: false,
      message: `补访凭据 ${ticket['凭据编号']} 已因${ticket['冲突说明'] || '同日实访冲突'}停止派工，不重复出队`,
    }
  }
  if (![TICKET_STATUS.waiting, TICKET_STATUS.failed].includes(String(ticket.status) as never)) {
    return { ok: false, message: `补访凭据 ${ticket['凭据编号']} 当前状态「${ticket.status}」，不能领取` }
  }
  const coverage = coverageFor(
    listRows(amphibianDomain.MODULE),
    String(ticket['调查水体'] ?? ''),
    String(ticket['调查日期'] ?? ''),
  )
  if (coverage.zeroConflict) {
    const proof = coverage.zeroConflict
    const updated = updateTicket(id, {
      status: TICKET_STATUS.conflicted,
      pending: true,
      abnormal: true,
      '冲突说明': `原组 ${rowNumber(proof)} 同日同水体提交整塘零遇见，传闻补访与实访重复`,
      '办理说明': `原组迟到零遇见报告已覆盖整塘，凭据 ${ticket['凭据编号']} 不重复出队`,
      '实办范围': '未发出',
      '仍欠实访': '无',
    })
    if (updated) audit(updated, '领取冲突', '未发出', '无', conflictMessage(ticket, proof))
    return { ok: false, message: conflictMessage(ticket, proof) }
  }
  if (coverage.complete) {
    const updated = updateTicket(id, {
      status: TICKET_STATUS.closed,
      pending: false,
      abnormal: false,
      '办理说明': `原组记录已覆盖整塘（岸边与水下均有实访），凭据 ${ticket['凭据编号']} 无需派工`,
      '实办范围': '无需派工',
      '仍欠实访': '无',
    })
    if (updated) audit(updated, '无需派工', '无需派工', '无', '原组材料补齐，按原编号说明完成情况')
    return { ok: false, message: `原组已在 ${ticket['调查日期']} 完成岸边与水下实访，无需领取补访凭据` }
  }

  const shoreProof = coverage.shore
  const owed = coverage.missing
  const scope = owed.length ? owed : ['无']
  const plan = shoreProof
    ? `先签认原组岸边结论（原编号 ${rowNumber(shoreProof)}），只发欠下的${owed.join('、')}实访，岸边不重复派人`
    : `整塘结案继续待核：未见岸边原始报告，本轮派${owed.join('、')}`

  const normalizedGroup = group.trim()
  if (!normalizedGroup) {
    const updated = updateTicket(id, {
      status: TICKET_STATUS.failed,
      pending: true,
      abnormal: false,
      '办理说明': `派工失败：未登记领取组，任务未发出。凭据编号 ${ticket['凭据编号']} 保持不变，补登记领取组后按同一编号重试`,
      '实办范围': '未发出（中断于派工）',
      '仍欠实访': owed.join('、'),
      '核发判断': plan,
    })
    if (updated) audit(updated, '派工失败', '未发出（中断于派工）', owed.join('、'), '未登记领取组，任务未发出')
    return {
      ok: false,
      message: `补访凭据 ${ticket['凭据编号']} 派工失败：未登记领取组。已保留同一编号，补登记领取组后可重试`,
    }
  }

  const task = `RW-${String(ticket['凭据编号']).replace('BF-', '')}-${owed.map((item) => item === SHORE ? 'S' : 'U').join('')}`
  const updated = updateTicket(id, {
    status: TICKET_STATUS.dispatching,
    pending: true,
    abnormal: false,
    '领取组': normalizedGroup,
    '领取时间': new Date().toISOString().slice(0, 19).replace('T', ' '),
    '任务编号': task,
    '实办范围': scope.join('、'),
    '仍欠实访': owed.join('、'),
    '办理说明': `凭据 ${ticket['凭据编号']} 已由${normalizedGroup}领取，${plan}；任务编号 ${task}`,
    '核发判断': plan,
  })
  if (updated) {
    audit(updated, '领取派工', scope.join('、'), owed.join('、'), plan)
  }
  const reference = coverage.records.map(rowNumber).filter(Boolean).join('、')
  return {
    ok: true,
    message: `补访凭据 ${ticket['凭据编号']} 已由${normalizedGroup}领取，${plan}${
      reference ? `；可对照原编号 ${reference}` : ''
    }。任务编号 ${task}，仍欠${owed.join('、')}实访`,
  }
}

/** 办理中断后按同一凭据编号重试，明确说明上次未发出的原因与当前实办范围。 */
export function retryRevisitDispatch(id: number, group = ''): ActionResult {
  const ticket = listRows(TICKET_KEY).find((row) => Number(row.id) === id)
  if (!ticket) {
    return { ok: false, message: `没有找到编号为 ${id} 的补访凭据` }
  }
  if (String(ticket.status) !== TICKET_STATUS.failed) {
    return { ok: false, message: `补访凭据 ${ticket['凭据编号']} 不在派工失败状态，无需重试` }
  }
  const reason = String(ticket['办理说明'] ?? '')
  const result = claimRevisitTicket(id, group)
  if (result.ok) {
    return {
      ok: true,
      message: `补访凭据 ${ticket['凭据编号']} 已按原编号重试并派工成功。上次中断原因：${reason}。${result.message}`,
    }
  }
  return { ok: false, message: `补访凭据 ${ticket['凭据编号']} 重试未派工：${result.message}（原中断原因：${reason}）` }
}

/** 记录原组迟到补交，并按同水体同日期重新核对补访凭据。 */
export function submitLateAmphibianReport(
  ticketId: number,
  values: Record<string, string>,
): ActionResult {
  const rows = listRows(TICKET_KEY)
  const ticket = rows.find((row) => Number(row.id) === ticketId)
  if (!ticket) {
    return { ok: false, message: `没有找到编号为 ${ticketId} 的补访凭据` }
  }
  const water = String(ticket['调查水体'] ?? '')
  const date = String(ticket['调查日期'] ?? '')
  const count = values['数量统计']?.trim() ?? '0'
  const segment = values['调查段']?.trim() || WHOLE
  const note = values['附注']?.trim() ?? ''
  const number = values['登记编号']?.trim() || `AMPH-LATE-${String(ticket['凭据编号']).slice(3)}`
  const entry: EntryRow = {
    id: nextId(listRows(amphibianDomain.MODULE)),
    status: '待确认',
    pending: true,
    abnormal: false,
    '调查水体': water,
    '物种名称': values['物种名称']?.trim() || '现场补报',
    '数量统计': count,
    '调查日期': date,
    '调查段': segment,
    '登记编号': number,
    '负责人': values['负责人']?.trim() || '原调查组',
    '生效版本': values['生效版本']?.trim() || '迟到补交',
    '附注': note,
  }
  saveRows(amphibianDomain.MODULE, [...listRows(amphibianDomain.MODULE), entry])
  const result = reconcileRevisitAfterReport(water, date, entry)
  return {
    ok: true,
    message: `原组迟到记录 ${number} 已补交（${water} · ${date}），${result.message}`,
  }
}

/**
 * 原组迟到记录落库后重新核对凭据：
 * 同日同水体整塘零遇见会与已领取的补访冲突，已覆盖水下则不再重复出队。
 */
export function reconcileRevisitAfterReport(
  water: string,
  date: string,
  report: EntryRow,
): ActionResult {
  const coverage = coverageFor(listRows(amphibianDomain.MODULE), water, date)
  const tickets = listRows(TICKET_KEY).filter(
    (ticket) =>
      String(ticket['调查水体'] ?? '') === water &&
      String(ticket['调查日期'] ?? '') === date &&
      isActiveTicket(ticket),
  )
  if (!tickets.length) {
    return { ok: true, message: '当天没有待办补访凭据，迟到记录只按原编号归档' }
  }
  let changed = false
  for (const ticket of tickets) {
    if (coverage.zeroConflict && isZero(report) && rowSegment(report) === WHOLE) {
      const updated = updateTicket(Number(ticket.id), {
        status: TICKET_STATUS.conflicted,
        pending: true,
        abnormal: true,
        '冲突说明': `原组 ${rowNumber(report)} 同日同水体提交整塘零遇见，与补访凭据 ${ticket['凭据编号']} 重复`,
        '办理说明': chainText(ticket, `原组迟到零遇见 ${rowNumber(report)} 到达，凭据停止派工并说明冲突`),
        '实办范围': ticket['实办范围'] || '未发出',
        '仍欠实访': '无',
      })
      if (updated) {
        changed = true
        audit(updated, '迟到零遇见冲突', String(updated['实办范围'] ?? ''), '无', `原组 ${rowNumber(report)} 覆盖整塘，补访不重复出队`)
      }
      continue
    }
    if (coverage.complete) {
      const updated = updateTicket(Number(ticket.id), {
        status: TICKET_STATUS.closed,
        pending: false,
        abnormal: false,
        '办理说明': chainText(ticket, `原组迟到记录 ${rowNumber(report)} 已补齐${rowSegment(report)}，凭据无需继续派工`),
        '仍欠实访': '无',
        '实办范围': ticket['实办范围'] || '无需派工',
      })
      if (updated) {
        changed = true
        audit(updated, '迟到记录补齐', String(updated['实办范围'] ?? '无需派工'), '无', '原组补齐整塘，凭据结案且不重复出队')
      }
      continue
    }
    if (isActiveTicket(ticket)) {
      const updated = updateTicket(Number(ticket.id), {
        '仍欠实访': coverage.missing.join('、'),
        '办理说明': chainText(ticket, `原组迟到记录 ${rowNumber(report)} 已补${rowSegment(report)}，实办范围收窄为${coverage.missing.join('、')}`),
      })
      if (updated) {
        changed = true
        audit(updated, '迟到部分补齐', String(updated['实办范围'] ?? ''), coverage.missing.join('、'), '按原编号收窄欠访范围')
      }
    }
  }
  if (!changed) {
    return { ok: true, message: '迟到记录已归档，仍欠的实访保持不变，补访凭据继续有效' }
  }
  return { ok: true, message: '已按同一凭据编号更新补访凭据与冲突说明，不重复出队' }
}

function chainText(ticket: EntryRow, next: string): string {
  const existing = String(ticket['办理说明'] ?? '').trim()
  if (!existing) return next
  return `${existing}；${next}`
}

/** 整塘结案：只有岸边与水下都有实访时才允许真正结案，否则继续待核。 */
export function closeRevisitTicket(id: number): ActionResult {
  const rows = listRows(TICKET_KEY)
  const ticket = rows.find((row) => Number(row.id) === id)
  if (!ticket) {
    return { ok: false, message: `没有找到编号为 ${id} 的补访凭据` }
  }
  const coverage = coverageFor(
    listRows(amphibianDomain.MODULE),
    String(ticket['调查水体'] ?? ''),
    String(ticket['调查日期'] ?? ''),
  )
  if (!coverage.complete) {
    const updated = updateTicket(id, {
      status: TICKET_STATUS.review,
      pending: true,
      abnormal: false,
      '办理说明': chainText(ticket, `整塘结案继续待核：仍欠${coverage.missing.join('、')}实访，水下未检查不能上报零`),
      '仍欠实访': coverage.missing.join('、'),
    })
    if (updated) audit(updated, '整塘待核', String(updated['实办范围'] ?? ''), coverage.missing.join('、'), '缺水下实访，不能用水下未检查上报零遇见')
    return {
      ok: false,
      message: `补访凭据 ${ticket['凭据编号']} 仍欠${coverage.missing.join('、')}实访，整塘结案继续待核，不能上报零`,
    }
  }
  const updated = updateTicket(id, {
    status: TICKET_STATUS.closed,
    pending: false,
    abnormal: false,
    '办理说明': chainText(ticket, '岸边与水下实访均已确认，按原编号结案'),
    '仍欠实访': '无',
  })
  if (updated) audit(updated, '整塘结案', String(updated['实办范围'] ?? ''), '无', '岸边与水下均有实访，按原编号结案')
  return { ok: true, message: `补访凭据 ${ticket['凭据编号']} 已整塘结案，原编号说明完成情况已归档` }
}

/** 补访凭据可执行动作随状态变化。 */
export function revisitTicketActions(ticket: EntryRow): string[] {
  const status = String(ticket.status)
  if (status === TICKET_STATUS.waiting) return ['领取凭据', '补交原组记录']
  if (status === TICKET_STATUS.failed) return ['重试办理', '补交原组记录']
  if (status === TICKET_STATUS.dispatching || status === TICKET_STATUS.review) {
    return ['整塘结案', '补交原组记录']
  }
  if (status === TICKET_STATUS.conflicted) return ['补交原组记录']
  return []
}

export function isTerminalTicket(ticket: EntryRow): boolean {
  return !ACTIVE_TICKET_STATUSES.includes(String(ticket.status) as never)
}

/** 补访凭据上的一条动作；领取/重试需要领取组，结案与补交按原编号办理。 */
export function runRevisitLocalAction(
  id: number,
  action: string,
  options: { group?: string; lateReport?: Record<string, string> } = {},
): ActionResult {
  if (action === '领取凭据') return claimRevisitTicket(id, options.group ?? '')
  if (action === '重试办理') return retryRevisitDispatch(id, options.group ?? '')
  if (action === '整塘结案') return closeRevisitTicket(id)
  if (action === '补交原组记录') {
    return submitLateAmphibianReport(id, options.lateReport ?? {})
  }
  if (action === '撤回凭据') {
    const ticket = listRows(TICKET_KEY).find((row) => Number(row.id) === id)
    if (!ticket) return { ok: false, message: `没有找到编号为 ${id} 的补访凭据` }
    if (String(ticket.status) === TICKET_STATUS.closed) {
      return { ok: false, message: `补访凭据 ${ticket['凭据编号']} 已结案，不能撤回` }
    }
    const updated = updateTicket(id, {
      status: TICKET_STATUS.voided,
      pending: false,
      abnormal: true,
      '办理说明': chainText(ticket, '值班员撤回凭据，欠访范围回到当天台账'),
    })
    if (updated) audit(updated, '撤回凭据', '未发出', String(ticket['仍欠实访'] ?? ''), '值班员撤回该次补访授权')
    return { ok: true, message: `补访凭据 ${ticket['凭据编号']} 已撤回，仍欠实访保留在当天台账` }
  }
  return { ok: false, message: `补访凭据没有登记「${action}」这个动作` }
}

export { TICKET_FIELDS, TICKET_STATUS }
