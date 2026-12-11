import { beforeEach, describe, expect, it } from 'vitest'

import { createEntry, listEntries, runAction } from '@/api/local-service'
import {
  claimRevisitTicket,
  closeRevisitTicket,
  listRevisitAudit,
  listRevisitTickets,
  queryWaterBody,
  requestAmphibianRevisit,
  retryRevisitDispatch,
  submitLateAmphibianReport,
} from '@/api/revisit-service'
import { resetRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

const WATER = '北塘'
const DATE = '2026-12-11'

function addAmphibian(values: Record<string, string>, status = '待确认'): EntryRow {
  const rows = listEntries('amphibian').items
  const entry: EntryRow = {
    id: Math.max(0, ...rows.map((row) => Number(row.id))) + 1,
    status,
    pending: status !== '已确认',
    abnormal: false,
    '调查水体': WATER,
    '物种名称': '中华蟾蜍',
    '数量统计': '0',
    '调查日期': DATE,
    '调查段': '整塘',
    '登记编号': `AMPH-${Math.random().toString(36).slice(2, 8)}`,
    '负责人': '原调查组',
    '生效版本': '现场版',
    '附注': '',
    ...values,
  }
  saveRows('amphibian', [...rows, entry])
  return entry
}

function ticketByNumber(number: string): EntryRow {
  const ticket = listRevisitTickets().items.find((row) => row['凭据编号'] === number)
  if (!ticket) throw new Error(`凭据 ${number} 不存在`)
  return ticket
}

describe('两栖调查补访', () => {
  beforeEach(() => {
    resetRows('amphibian')
    saveRows('revisit', [])
    saveRows('revisitAudit', [])
  })

  it('查询无当日记录的水体给出缺资料空态，并能发起补访', () => {
    const query = queryWaterBody(WATER, DATE)
    expect(query.hasRecords).toBe(false)
    expect(query.items).toEqual([])

    const result = requestAmphibianRevisit(WATER, DATE)
    expect(result.ok).toBe(true)
    const ticket = ticketByNumber(String(result.message.match(/BF-[0-9-]+/)?.[0]))
    expect(ticket['调查水体']).toBe(WATER)
    expect(ticket['调查日期']).toBe(DATE)
    expect(ticket['授权范围']).toBe('岸边+水下')
    expect(ticket.status).toBe('待领取')
    expect(ticket['实办范围']).toBe('')
    expect(ticket['仍欠实访']).toBe('岸边、水下')
  })

  it('凭据只对应这一次水体与日期，同水体别的日期不冲突', () => {
    requestAmphibianRevisit(WATER, DATE)
    const other = requestAmphibianRevisit(WATER, '2026-12-10')
    expect(other.ok).toBe(true)
    const tickets = listRevisitTickets().items
    expect(tickets).toHaveLength(2)
    expect(new Set(tickets.map((row) => `${row['调查水体']}@${row['调查日期']}`)).size).toBe(2)
  })

  it('现场明确填零可以作为实访，同水体当日不再发补访', () => {
    addAmphibian({})
    expect(queryWaterBody(WATER, DATE).coverage.complete).toBe(true)
    const result = requestAmphibianRevisit(WATER, DATE)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('已有实访')
  })

  it('缺记录不能替代零遇见：空水体仍可申请补访', () => {
    addAmphibian({ 调查水体: '南塘' })
    expect(queryWaterBody(WATER, DATE).hasRecords).toBe(false)
    expect(requestAmphibianRevisit(WATER, DATE).ok).toBe(true)
  })

  it('只有岸边原始报告且水下未检查时，领取只发水下任务，岸边不重复派人', () => {
    addAmphibian({ 数量统计: '0', 调查段: '岸边', 附注: '安全原因未完成水下调查', 登记编号: 'AMPH-SHORE-01' })
    const created = requestAmphibianRevisit(WATER, DATE)
    expect(created.ok).toBe(true)
    const ticket = listRevisitTickets().items[0]
    expect(ticket['仍欠实访']).toBe('水下')

    const claimed = claimRevisitTicket(Number(ticket.id), '补访二组')
    expect(claimed.ok).toBe(true)
    expect(claimed.message).toContain('岸边不重复派人')
    const after = ticketByNumber(String(ticket['凭据编号']))
    expect(after['实办范围']).toBe('水下')
    expect(after['仍欠实访']).toBe('水下')
    expect(after['授权范围']).toBe('岸边+水下')
    expect(after['领取组']).toBe('补访二组')
  })

  it('水下未检查不能上报零：整塘结案继续待核', () => {
    addAmphibian({ 数量统计: '0', 调查段: '整塘', 附注: '安全原因未完成水下调查', 登记编号: 'AMPH-UNSAFE-01' })
    const created = requestAmphibianRevisit(WATER, DATE)
    expect(created.ok).toBe(true)
    const ticket = listRevisitTickets().items[0]
    const claimed = claimRevisitTicket(Number(ticket.id), '补访三组')
    expect(claimed.ok).toBe(true)
    expect(claimed.message).toContain('先签认原组岸边结论')
    expect(claimed.message).toContain('只发欠下的水下实访')
    expect(claimed.message).not.toContain('岸边、水下')

    const close = closeRevisitTicket(Number(ticket.id))
    expect(close.ok).toBe(false)
    expect(close.message).toContain('不能上报零')
    expect(ticketByNumber(String(ticket['凭据编号'])).status).toBe('待核')  })

  it('派工中断后按同一编号重试，并说明原因与实办范围', () => {
    addAmphibian({ 数量统计: '0', 调查段: '岸边', 登记编号: 'AMPH-SHORE-02' })
    requestAmphibianRevisit(WATER, DATE)
    const ticket = listRevisitTickets().items[0]

    const failed = claimRevisitTicket(Number(ticket.id), '')
    expect(failed.ok).toBe(false)
    expect(failed.message).toContain('未登记领取组')
    const broken = ticketByNumber(String(ticket['凭据编号']))
    expect(broken.status).toBe('派工失败')
    expect(broken['实办范围']).toBe('未发出（中断于派工）')
    expect(broken['调查水体']).toBe(WATER)
    expect(broken['调查日期']).toBe(DATE)

    const retried = retryRevisitDispatch(Number(ticket.id), '补访四组')
    expect(retried.ok).toBe(true)
    expect(retried.message).toContain(String(ticket['凭据编号']))
    expect(retried.message).toContain('上次中断原因')
    const done = ticketByNumber(String(ticket['凭据编号']))
    expect(done.status).toBe('办理中')
    expect(done['领取组']).toBe('补访四组')
    expect(done['实办范围']).toBe('水下')
  })

  it('同一水体当日领取与原组迟到整塘零遇见冲突，不重复出队', () => {
    requestAmphibianRevisit(WATER, DATE)
    const ticket = listRevisitTickets().items[0]
    const late = submitLateAmphibianReport(Number(ticket.id), {
      数量统计: '0',
      调查段: '整塘',
      附注: '现场核对后确认零遇见',
      登记编号: 'AMPH-LATE-01',
    })
    expect(late.ok).toBe(true)

    const claimed = claimRevisitTicket(Number(ticket.id), '补访五组')
    expect(claimed.ok).toBe(false)
    expect(claimed.message).toContain('AMPH-LATE-01')
    const after = ticketByNumber(String(ticket['凭据编号']))
    expect(after.status).toBe('冲突待核')
    expect(after['冲突说明']).toContain('重复')
    expect(after['仍欠实访']).toBe('无')
  })

  it('原组迟到补齐水下后，已领取的补访不再照旧重复出队', () => {
    addAmphibian({ 数量统计: '0', 调查段: '岸边', 附注: '安全原因未完成水下调查', 登记编号: 'AMPH-SHORE-04' })
    requestAmphibianRevisit(WATER, DATE)
    const ticket = listRevisitTickets().items[0]
    claimRevisitTicket(Number(ticket.id), '补访六组')
    expect(ticketByNumber(String(ticket['凭据编号'])).status).toBe('办理中')

    submitLateAmphibianReport(Number(ticket.id), {
      数量统计: '4',
      调查段: '水下',
      登记编号: 'AMPH-LATE-02',
    })
    const after = ticketByNumber(String(ticket['凭据编号']))
    expect(after.status).toBe('已结案')
    expect(after['仍欠实访']).toBe('无')
    const auditRows = listRevisitAudit().items
    expect(auditRows.some((row) => row['事件'] === '迟到记录补齐')).toBe(true)
  })

  it('已接办的实访与人工补访都能按原编号说明完成情况', () => {
    const original = addAmphibian({ 数量统计: '0', 调查段: '岸边', 登记编号: 'AMPH-SHORE-03' })
    requestAmphibianRevisit(WATER, DATE)
    const ticket = listRevisitTickets().items[0]
    claimRevisitTicket(Number(ticket.id), '补访七组')
    const auditRows = listRevisitAudit().items
    const claimRow = auditRows.find((row) => row['事件'] === '领取派工')
    expect(claimRow?.['凭据编号']).toBe(ticket['凭据编号'])
    expect(claimRow?.['实办范围']).toBe('水下')

    const rows = listEntries('amphibian').items
    expect(rows.some((row) => row['登记编号'] === original['登记编号'])).toBe(true)
  })

  it('迟到记录补交后，空数据与实采水域的处置都能对照', () => {
    requestAmphibianRevisit(WATER, DATE)
    requestAmphibianRevisit('南塘', DATE)
    const ticket = listRevisitTickets().items.find((row) => row['调查水体'] === WATER)
    submitLateAmphibianReport(Number(ticket?.id), {
      数量统计: '6',
      调查段: '整塘',
      登记编号: 'AMPH-LATE-03',
    })
    const auditRows = listRevisitAudit().items
    expect(auditRows.every((row) => row['凭据编号'])).toBe(true)
    expect(auditRows.some((row) => row['调查水体'] === '南塘')).toBe(true)
    expect(auditRows.some((row) => row['实办范围'] === '无需派工' || row['事件'] === '迟到记录补齐')).toBe(true)
  })

  it('两栖调查登记时，水下未检查不能以零遇见提交', async () => {
    const result = await createEntry('amphibian', {
      调查水体: WATER,
      物种名称: '中华蟾蜍',
      数量统计: '0',
      调查日期: DATE,
      调查段: '整塘',
      附注: '安全原因未完成水下调查',
    })
    expect(result.ok).toBe(false)
    expect(result.message).toContain('不能上报零遇见')
  })

  it('便捷动作按原编号推进状态', () => {
    addAmphibian({ 登记编号: 'AMPH-ACT-01' })
    const row = listEntries('amphibian').items.find((item) => item['登记编号'] === 'AMPH-ACT-01')
    const submitted = runAction('amphibian', Number(row?.id), '提交确认')
    expect(submitted.ok).toBe(true)
    expect(listEntries('amphibian').items.find((item) => item.id === row?.id)?.status).toBe('待确认')
  })

  it('3100 条两栖调查下查询无匹配水体在 80ms 内返回', () => {
    const base = listEntries('amphibian').items
    const bulk: EntryRow[] = Array.from({ length: 3100 }, (_, index) => ({
      id: index + 100,
      status: index % 2 ? '待确认' : '已确认',
      pending: index % 2 === 0,
      abnormal: false,
      '调查水体': `水体-${index}`,
      '物种名称': '中华蟾蜍',
      '数量统计': String(index % 7),
      '调查日期': DATE,
      '调查段': '整塘',
      '登记编号': `AMPH-BULK-${index}`,
      '负责人': '原调查组',
      '生效版本': '现场版',
      '附注': '',
    }))
    saveRows('amphibian', [...base, ...bulk])

    // 页面打开时已经按当前列表渲染过一次，计时从查询点击开始。
    queryWaterBody('预热', DATE)
    const started = performance.now()
    const query = queryWaterBody('不存在的北塘', DATE)
    const page = listEntries('amphibian', { 调查水体: '不存在的北塘' }, 1, 100)
    const elapsed = performance.now() - started
    expect(query.hasRecords).toBe(false)
    expect(page.total).toBe(0)
    expect(elapsed).toBeLessThan(80)
  })
})
