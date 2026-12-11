<template>
  <article class="revisit-card" data-testid="revisit-panel">
    <header class="revisit-head">
      <div>
        <h3>{{ habitat ? '补访领取与核发' : '调查水体补访' }}</h3>
        <p v-if="habitat">
          按凭据编号判断这轮能否先签已证实的岸边结论、只发欠下的水下任务，还是整塘结案继续待核。
        </p>
        <p v-else>
          按调查水体核对当日现场材料。缺记录不等于零遇见；确实未访的水体可申请补访凭据。
        </p>
      </div>
      <span class="revisit-date">调查日期 {{ today }}</span>
    </header>

    <div v-if="!habitat" class="filter-bar revisit-query">
      <label class="filter-item">
        <span>调查水体</span>
        <input v-model="waterQuery" data-testid="water-query-input" placeholder="按调查水体检索" />
      </label>
      <button class="btn" data-testid="water-query" type="button" @click="queryWater">查询水体</button>
      <button class="btn ghost" data-testid="water-query-reset" type="button" @click="resetQuery">重置条件</button>
    </div>

    <div v-if="!habitat && answered" class="revisit-answer">
      <div v-if="!trimmedQuery" class="revisit-empty" data-testid="water-empty">
        <strong>请先输入调查水体</strong>
        <span>输入值班记录上的水体名称后查询，可看到当日实访与欠访情况。</span>
      </div>
      <div v-else-if="!hasRecords" class="revisit-empty" data-testid="water-empty">
        <strong>该水体在 {{ today }} 没有当日调查记录</strong>
        <span>
          没有现场材料说明这次调查确实未访，或原组报告尚未送达。缺记录不能按零遇见结案，
          可申请补访凭据；凭据只对应 {{ trimmedQuery }} 与 {{ today }} 这一次调查。
        </span>
        <button class="btn primary" data-testid="request-revisit" type="button" @click="requestRevisit">
          为 {{ trimmedQuery }} 申请补访凭据
        </button>
      </div>
      <div v-else class="revisit-found" data-testid="water-found">
        <strong>{{ trimmedQuery }} 在 {{ today }} 有 {{ matched.length }} 条当日记录</strong>
        <span>实访覆盖：{{ coverageText }}。已有现场材料按原编号说明完成情况，不重复派人。</span>
        <button
          v-if="coverageMissing"
          class="btn primary"
          data-testid="request-revisit"
          type="button"
          @click="requestRevisit"
        >
          为 {{ trimmedQuery }} 申请补访凭据（仍欠{{ coverageMissing }}）
        </button>
      </div>
    </div>

    <p v-if="messageError" class="error-text" data-testid="revisit-error">{{ messageError }}</p>
    <p v-if="messageOk" class="revisit-success" data-testid="revisit-message">{{ messageOk }}</p>

    <div class="revisit-ticket-head">
      <h4>{{ habitat ? '可领取的补访凭据' : '补访凭据' }}</h4>
      <button class="btn ghost" type="button" data-testid="revisit-refresh" @click="refresh">刷新</button>
    </div>
    <div v-if="!tickets.length" class="revisit-empty small" data-testid="revisit-empty">
      <strong>没有待办的补访凭据</strong>
      <span v-if="habitat">
        当天水体在两栖调查里查询 0 条记录时，先申请补访，凭据才会出现在这里。
      </span>
      <span v-else>查询并申请后凭据会列在这里；办理中断后按同一凭据编号重试。</span>
    </div>
    <div v-else class="table-scroll">
      <table class="data-table" data-testid="revisit-table">
        <thead>
          <tr>
            <th>凭据编号</th>
            <th>调查水体</th>
            <th>调查日期</th>
            <th>授权范围</th>
            <th>实办范围</th>
            <th>仍欠实访</th>
            <th>核发判断</th>
            <th>办理状态</th>
            <th>说明</th>
            <th>可执行动作</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="ticket in tickets"
            :key="ticket.id"
            :data-testid="`revisit-row-${ticket.id}`"
            :data-status="ticket.status"
          >
            <td>{{ ticket['凭据编号'] }}</td>
            <td>{{ ticket['调查水体'] }}</td>
            <td>{{ ticket['调查日期'] }}</td>
            <td>{{ ticket['授权范围'] }}</td>
            <td data-testid="ticket-scope">{{ ticket['实办范围'] || '—' }}</td>
            <td data-testid="ticket-owed">{{ ticket['仍欠实访'] || '—' }}</td>
            <td>{{ ticket['核发判断'] || '—' }}</td>
            <td>{{ ticket.status }}</td>
            <td>
              <span>{{ ticket['办理说明'] || '—' }}</span>
              <span v-if="ticket['冲突说明']" class="revisit-conflict">{{ ticket['冲突说明'] }}</span>
            </td>
            <td class="row-actions">
              <button
                v-for="action in actionsFor(ticket)"
                :key="action"
                class="link"
                type="button"
                :data-testid="`revisit-action-${ticket.id}-${action}`"
                @click="openAction(action, ticket)"
              >
                {{ action }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="revisit-ticket-head">
      <h4>办理记录</h4>
      <span v-if="queryElapsed" class="revisit-elapsed" data-testid="query-elapsed">
        查询计时 {{ queryElapsed }} ms
      </span>
      <button class="btn ghost" type="button" data-testid="audit-refresh" @click="refresh">刷新</button>
    </div>
    <div v-if="!audit.length" class="revisit-empty small" data-testid="audit-empty">
      <strong>暂无办理记录</strong>
      <span>申请、派工、冲突与结案都会按凭据编号留痕，方便回头对照空数据与实际已采水域的处置。</span>
    </div>
    <div v-else class="table-scroll">
      <table class="data-table" data-testid="audit-table">
        <thead>
          <tr>
            <th>记录时间</th>
            <th>凭据编号</th>
            <th>调查水体</th>
            <th>调查日期</th>
            <th>事件</th>
            <th>实办范围</th>
            <th>仍欠实访</th>
            <th>说明</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in audit" :key="item.id" :data-testid="`audit-row-${item.id}`">
            <td>{{ item['记录时间'] }}</td>
            <td>{{ item['凭据编号'] }}</td>
            <td>{{ item['调查水体'] }}</td>
            <td>{{ item['调查日期'] }}</td>
            <td>{{ item['事件'] }}</td>
            <td>{{ item['实办范围'] }}</td>
            <td>{{ item['仍欠实访'] }}</td>
            <td>{{ item['说明'] }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="pendingAction" class="modal-backdrop" data-testid="revisit-modal">
      <form class="modal" @submit.prevent="submitAction">
        <h3>{{ pendingAction.action }} · {{ pendingAction.ticket['凭据编号'] }}</h3>
        <p class="revisit-modal-note">
          {{ pendingAction.ticket['调查水体'] }} · {{ pendingAction.ticket['调查日期'] }}，
          实办范围 {{ pendingAction.ticket['实办范围'] || '尚未派工' }}，
          仍欠 {{ pendingAction.ticket['仍欠实访'] || '无' }}。
        </p>
        <label class="create-field">
          <span>领取组（领取与重试必填，留空模拟派工中断）</span>
          <input
            v-model="group"
            data-testid="revisit-group-input"
            placeholder="如 补访二组"
          />
        </label>
        <template v-if="pendingAction.action === '补交原组记录'">
          <label class="create-field">
            <span>数量统计</span>
            <input v-model="lateCount" data-testid="late-count-input" placeholder="现场实际计数，可填 0" />
          </label>
          <label class="create-field">
            <span>调查段</span>
            <input v-model="lateSegment" data-testid="late-segment-input" placeholder="整塘 / 岸边 / 水下" />
          </label>
          <label class="create-field">
            <span>附注</span>
            <input v-model="lateNote" data-testid="late-note-input" placeholder="如 安全原因未完成水下调查" />
          </label>
          <label class="create-field">
            <span>登记编号</span>
            <input v-model="lateNumber" data-testid="late-number-input" placeholder="原组登记编号；留空自动生成" />
          </label>
        </template>
        <div class="page-actions">
          <button class="btn" type="button" @click="pendingAction = null">取消</button>
          <button class="btn primary" data-testid="revisit-submit" type="submit">确认{{ pendingAction.action }}</button>
        </div>
      </form>
    </div>
  </article>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import {
  listRevisitAudit,
  listRevisitTickets,
  queryWaterBody,
  requestAmphibianRevisit,
  revisitTicketActions,
  runRevisitLocalAction,
} from '@/api/revisit-service'
import type { EntryRow } from '@/data/types'

const props = defineProps<{ mode: string; today: string; afterChange?: () => void }>()

const habitat = computed(() => props.mode === 'habitat')
const waterQuery = ref('')
const answered = ref(false)
const matched = ref<EntryRow[]>([])
const coverageText = ref('')
const coverageMissing = ref('')
const queryElapsed = ref(0)
const tickets = ref<EntryRow[]>([])
const audit = ref<EntryRow[]>([])
const messageOk = ref('')
const messageError = ref('')

const pendingAction = ref<{ action: string; ticket: EntryRow } | null>(null)
const group = ref('')
const lateCount = ref('')
const lateSegment = ref('整塘')
const lateNote = ref('')
const lateNumber = ref('')

const trimmedQuery = computed(() => waterQuery.value.trim())
const hasRecords = computed(() => matched.value.length > 0)

function refresh() {
  tickets.value = listRevisitTickets().items
  audit.value = listRevisitAudit().items
}

function notify(ok: boolean, text: string) {
  messageOk.value = ok ? text : ''
  messageError.value = ok ? '' : text
}

function queryWater() {
  messageOk.value = ''
  messageError.value = ''
  // 查询点击只记录起点，真正的核对排到下一项计时任务里，便于从点击起算耗时。
  const startedAt = performance.now()
  setTimeout(() => {
    const result = queryWaterBody(waterQuery.value, props.today)
    answered.value = true
    matched.value = result.items
    coverageText.value = result.hasRecords
      ? result.coverage.missing.length
        ? `已核实 ${result.coverage.records.length} 条，仍欠${result.coverage.missing.join('、')}`
        : '岸边与水下均有实访'
      : ''
    coverageMissing.value = result.coverage.missing.join('、')
    queryElapsed.value = Math.round((performance.now() - startedAt) * 100) / 100
    refresh()
  }, 0)
}

function resetQuery() {
  waterQuery.value = ''
  answered.value = false
  matched.value = []
  coverageText.value = ''
  coverageMissing.value = ''
  messageOk.value = ''
  messageError.value = ''
  refresh()
}

function requestRevisit() {
  const result = requestAmphibianRevisit(waterQuery.value, props.today)
  notify(result.ok, result.message)
  refresh()
  props.afterChange?.()
}

function actionsFor(ticket: EntryRow): string[] {
  return revisitTicketActions(ticket)
}

function openAction(action: string, ticket: EntryRow) {
  messageOk.value = ''
  messageError.value = ''
  group.value = String(ticket['领取组'] ?? '')
  lateCount.value = ''
  lateSegment.value = '整塘'
  lateNote.value = ''
  lateNumber.value = String(ticket['关联编号'] ?? '').split('、')[0].trim()
  pendingAction.value = { action, ticket }
}

function submitAction() {
  const current = pendingAction.value
  if (!current) return
  const result = current.action === '补交原组记录'
    ? runRevisitLocalAction(Number(current.ticket.id), current.action, {
        lateReport: {
          数量统计: lateCount.value,
          调查段: lateSegment.value,
          附注: lateNote.value,
          登记编号: lateNumber.value,
        },
      })
    : runRevisitLocalAction(Number(current.ticket.id), current.action, { group: group.value })
  notify(result.ok, result.message)
  pendingAction.value = null
  refresh()
  props.afterChange?.()
}

refresh()
</script>
