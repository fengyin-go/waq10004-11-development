import type { EntryRow } from '@/data/types'

export const MODULE = 'amphibian'
export const ENTITY = '两栖调查'
export const NAME = '两栖调查'
export const OPERATION_TERM = "确认记录"
export const FIELDS = ["调查水体", "物种名称", "数量统计", "调查日期", "调查段", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["调查水体", "物种名称", "数量统计"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"确认记录": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

// 现场记录里的“未检查”说明不能当成零遇见：零遇见必须是实际到过现场后填的 0。
const UNCHECKED_NOTE = /(未完成|没有完成|没完成|未能完成|未检查|没有检查|无法检查|看不到|未观测|没有观测)/

export function ruleError(values: Record<string, string>): string | null {
  const count = (values['数量统计'] ?? '').trim()
  const segment = (values['调查段'] ?? '').trim()
  const note = values['附注'] ?? ''
  if (count !== '0') return null
  const underwater = segment === '' || segment.includes('水下') || segment === '整塘'
  if (underwater && UNCHECKED_NOTE.test(note)) {
    return '水下未检查不能上报零遇见，请先完成实访或申请补访凭据'
  }
  return null
}

export function normalize(values: Record<string, string>, today: string): Record<string, string> {
  return {
    ...values,
    // 老记录没有日期时按登记当天算；补访凭据也必须落在同一天才能对上。
    "调查日期": values['调查日期']?.trim() || today,
    // 没有写调查段的现场记录按整塘处理。
    "调查段": values['调查段']?.trim() || '整塘',
  }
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
