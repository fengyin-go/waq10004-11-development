<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div v-if="meta.key === 'amphibian'" class="revisit-mount" data-testid="amphibian-revisit">
      <RevisitPanel mode="amphibian" :today="today" :after-change="reload" />
    </div>

    <div v-if="meta.key === 'habitat'" class="revisit-mount" data-testid="habitat-revisit">
      <RevisitPanel mode="habitat" :today="today" :after-change="reload" />
    </div>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit" @click="page = 1">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>
    <p v-if="total > PAGE_SIZE" class="pager" data-testid="pager">
      第 {{ page }} / {{ pageCount }} 页，共 {{ total }} 条
      <button class="btn ghost" type="button" data-testid="prev-page" :disabled="page <= 1" @click="goPage(-1)">上一页</button>
      <button class="btn ghost" type="button" data-testid="next-page" :disabled="page >= pageCount" @click="goPage(1)">下一页</button>
    </p>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state" data-testid="empty-state">
            <template v-if="meta.key === 'amphibian'">
              {{ meta.name }}没有匹配「{{ activeFilterText }}」的记录，当前筛选 0 条；可换一个水体，
              或在下方「调查水体补访」里核对当日材料后申请补访凭据。
            </template>
            <template v-else-if="hasFilters">
              {{ meta.name }}没有匹配「{{ activeFilterText }}」的记录，当前筛选 0 条；可重置条件查看全部。
            </template>
            <template v-else>
              暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
            </template>
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text" data-testid="page-error">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import RevisitPanel from '@/components/RevisitPanel.vue'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
  statusCounts,
} from '@/api/local-service'
import { today as currentDay } from '@/domain/revisit'
import { reconcileRevisitAfterReport, runRevisitLocalAction } from '@/api/revisit-service'
import type { EntryRow } from '@/data/types'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const today = currentDay()
const rows = ref<EntryRow[]>([])
const total = ref(0)
const page = ref(1)
const PAGE_SIZE = 100
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const appliedFilters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const hasFilters = computed(() =>
  Object.values(appliedFilters.value).some((value) => String(value).trim() !== ''),
)
const statusCount = ref<Record<string, number>>({})
const pageCount = computed(() => Math.max(1, Math.ceil(total.value / PAGE_SIZE)))

function goPage(delta: number) {
  page.value = Math.min(Math.max(1, page.value + delta), pageCount.value)
  void reload()
}
const activeFilterText = computed(() =>
  Object.entries(appliedFilters.value)
    .filter(([, value]) => String(value).trim() !== '')
    .map(([field, value]) => `${field}「${value.trim()}」`)
    .join('、'),
)
const stats = computed(() => {
  const counts = statusCount.value
  const pending = counts[meta.statuses[1]] ?? 0
  const confirmedKey = meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1]
  return [
    { label: meta.metrics[0], value: total.value },
    { label: meta.metrics[1], value: pending },
    { label: meta.metrics[2], value: counts[confirmedKey] ?? 0 },
  ]
})
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: statusCount.value[status] ?? 0,
  })),
)

function resetFilters() {
  filters.value = {}
  page.value = 1
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const values = { ...createValues.value }
    const result = await createEntry(meta.key, values)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
    if (meta.key === 'amphibian') {
      const water = String(values['调查水体'] ?? '').trim()
      const date = String(values['调查日期'] ?? '').trim() || today
      const latest = listEntries('amphibian').items
        .filter((row) => String(row['调查水体'] ?? '').trim() === water && String(row['调查日期'] ?? date) === date)
        .sort((left, right) => Number(right.id) - Number(left.id))[0]
      if (water && latest) {
        reconcileRevisitAfterReport(water, date, latest)
      }
    }
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = meta.key === 'revisit'
      ? runRevisitLocalAction(Number(row.id), action)
      : await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  const snapshot = { ...filters.value }
  try {
    const payload = await listEntries(meta.key, snapshot, page.value, PAGE_SIZE)
    if (current !== requestNumber) return
    appliedFilters.value = snapshot
    rows.value = payload.items
    total.value = payload.total
    statusCount.value = statusCounts(meta.key, snapshot)
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(reload)
</script>
