import { formatDateInput } from './timeInput'
import { convertViewTime } from './viewTimeZone'
import type { ViewTimeZone } from './viewTimeZone'
import type { Appearance } from './appearance'
import type { DateInputRules } from './dateBlocks'
import type { ColumnStyle } from './columnStyle'
import type { ShortcutBindings } from './shortcuts'

export const fieldTypes = {
  text: 'Короткий текст', longText: 'Довгий текст', number: 'Число', boolean: 'Прапорець',
  date: 'Дата', dateTime: 'Дата й час', select: 'Вибір зі списку', relation: 'Зв’язок',
  multiRelation: 'Кілька зв’язків', url: 'Посилання', duration: 'Тривалість', taskDuration: 'Сума часу за задачею',
} as const
export type FieldType = keyof typeof fieldTypes
export type Value = string | number | boolean | string[] | null
export type Values = Record<string, Value>
export type Field = {
  id: string; name: string; type: FieldType; required?: boolean; options?: string[] | null
  targetEntityId?: string | null; startFieldId?: string | null; endFieldId?: string | null
}
export const operators = {
  eq: 'Дорівнює', neq: 'Не дорівнює', contains: 'Містить текст', includes: 'Містить запис',
  gt: 'Більше / пізніше', lt: 'Менше / раніше', empty: 'Порожнє', notEmpty: 'Заповнене', today: 'Сьогодні',
} as const
export type Operator = keyof typeof operators
export type Filter = { fieldId: string; operator: Operator; value?: Value }
export type View = {
  id: string; name: string; columns: string[]; groupBy?: string | null
  sortBy?: string | null; descending?: boolean; filters?: Filter[] | null; matchAny?: boolean
  timeZone?: ViewTimeZone | null; stats?: Stat[] | null; columnStyles?: Record<string, ColumnStyle> | null
}
export const aggregations = {
  count: 'Кількість', sum: 'Сума', avg: 'Середнє', min: 'Мінімум', max: 'Максимум', distinct: 'Унікальних значень',
} as const
export type Aggregation = keyof typeof aggregations
export const statWindows = { all: 'Увесь час', today: 'Сьогодні', week: 'Поточний тиждень', month: 'Поточний місяць', year: 'Поточний рік' } as const
export type StatWindow = keyof typeof statWindows
export const statBuckets = { day: 'за день', week: 'за тиждень', month: 'за місяць' } as const
export type StatBucket = keyof typeof statBuckets
export type Stat = {
  id: string; title: string; enabled: boolean; aggregation?: Aggregation | null; fieldId?: string | null
  scope: 'view' | 'entity'; filters?: Filter[] | null; matchAny?: boolean; dateFieldId?: string | null
  window: StatWindow; per?: StatBucket | null; format?: 'number' | 'duration' | 'hours' | null; expression?: string | null
}
export const sources = { fixed: 'Стале значення', current: 'Поточний запис', now: 'Поточні дата й час', today: 'Сьогоднішня дата' } as const
export type Source = keyof typeof sources
export type Assignment = { fieldId: string; source: Source; value?: Value }
export type SmartButton = { id: string; name: string; action: 'create' | 'update'; targetEntityId?: string | null; assignments: Assignment[] }
export type Definition = { name: string; singular: string; icon: string; titleFieldId: string; fields: Field[]; views: View[]; buttons: SmartButton[]
  copyFieldId?: string | null; cardCopyFieldId?: string | null }
export type Entity = { id: string; version: number; definition: Definition }
export type Entry = { id: string; entityId: string; version: number; createdAt: string; values: Values }
export const preferenceLabels = {
  search: 'Пошук у таблиці', totals: 'Підсумки та тривалість', buttons: 'Розумні кнопки',
  shortcuts: 'Клавіатурні скорочення', collapseGroups: 'Згортання груп', duplicate: 'Дублювання записів',
  mcpEditGenerated: 'Дозволити MCP змінювати записи, внесені через MCP',
} as const
export type Preferences = Record<keyof typeof preferenceLabels, boolean> & {
  use12HourClock: boolean; appearance?: Appearance | null; shortcutBindings?: ShortcutBindings | null
  compactWidth?: boolean; columnWidths?: Record<string, Record<string, number>> | null
  durationFormat?: DurationFormat
  nonWorkingDays?: string[] | null
  sidebarMode?: SidebarMode
  dateInputCheck?: DateInputRules['dateInputCheck']; dateInputCorrection?: DateInputRules['dateInputCorrection']; dateInputAutoAdvance?: boolean
}
export const durationFormats = { decimal: '1.5', words: '1 година 30 хв', combined: '1 година 30 хв (1.5)' } as const
export type DurationFormat = keyof typeof durationFormats
export const sidebarModes = { open: 'Завжди відкрита', collapsed: 'Завжди згорнута (лише іконки)', hover: 'Згорнута, розкривається при наведенні' } as const
export type SidebarMode = keyof typeof sidebarModes
export type Workspace = { entities: Entity[]; records: Entry[]; preferences: Preferences }

export async function request<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal, extraHeaders?: HeadersInit): Promise<T> {
  const headers = new Headers(extraHeaders)
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  const response = await fetch('/api' + path, {
    method,
    signal,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) {
    const details = await response.json().catch(() => null)
    throw new Error(details?.detail ?? 'Запит завершився помилкою (' + response.status + ').')
  }
  return response.status === 204 ? undefined as T : await response.json() as T
}

export const newId = () => crypto.randomUUID().replaceAll('-', '')
export const isBlank = (value?: Value) => value == null || value === '' || (Array.isArray(value) && !value.length)

/** Пояснення, чому поле тимчасово не можна змінити. */
export const unavailableHint = (entity: Entity, field: Field) => entity.id === 'journal' && field.id === 'entryFromA'
  ? 'Тимчасово недоступно: ведеться дослідження. Передача типу роботи в ITA поки не реалізована.' : undefined

/** Переданий в ITA запис заблоковано, доки не знято позначку. Сервер перевіряє те саме. */
export const transferLocked = (entity: Entity, values: Values) => entity.id === 'journal' && values.transferred === true
export const lockHint = 'Запис передано в ITA, тому поля заблоковано. Щоб змінити їх, зніміть «Передано в ITA».'

/** Значення для нового запису за зразком: позначки про передачу й походження стосуються лише зразка. */
export const sampleValues = (entity: Entity, values: Values): Values => entity.id !== 'journal' ? values
  : Object.fromEntries(Object.entries(values).filter(([id]) => id !== 'transferred' && id !== 'generated'))

export function freshEntity(): Entity {
  return {
    id: newId(), version: 0,
    definition: {
      name: '', singular: '', icon: 'folder', titleFieldId: 'title',
      fields: [{ id: 'title', name: 'Назва', type: 'text' }],
      views: [{ id: 'all', name: 'Усі записи', columns: ['title'] }], buttons: [],
    },
  }
}

export const iconLabels = { journal: 'Книга', tasks: 'Задачі', folder: 'Папка', people: 'Люди', tag: 'Мітка', calendar: 'Календар' }

export function localNow(instant = new Date()) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return String(instant.getFullYear()).padStart(4, '0') + '-' + pad(instant.getMonth() + 1) + '-' + pad(instant.getDate()) +
    'T' + pad(instant.getHours()) + ':' + pad(instant.getMinutes())
}
export const today = (instant?: Date) => localNow(instant).slice(0, 10)
export function getValue(field: Field, values: Values): Value {
  if (field.type !== 'duration') return values[field.id] ?? (field.type === 'boolean' ? false : null)
  const start = values[field.startFieldId ?? '']
  const end = values[field.endFieldId ?? '']
  if (typeof start !== 'string' || typeof end !== 'string') return null
  const minutes = (Date.parse(end + 'Z') - Date.parse(start + 'Z')) / 60_000
  return Number.isFinite(minutes) && minutes >= 0 ? minutes : null
}

const taskDurationCache = new WeakMap<Workspace, Map<string, number>>()

function taskDurations(workspace: Workspace) {
  const cached = taskDurationCache.get(workspace)
  if (cached) return cached
  const journal = workspace.entities.find(entity => entity.id === 'journal')
  const link = journal?.definition.fields.find(item => item.id === 'task' && item.type === 'relation' && item.targetEntityId === 'tasks')
  const duration = journal?.definition.fields.find(item => item.id === 'duration' && item.type === 'duration')
  const totals = new Map<string, number>()
  if (link && duration) {
    for (const row of workspace.records) {
      const task = row.values[link.id]
      if (row.entityId !== journal?.id || typeof task !== 'string') continue
      totals.set(task, (totals.get(task) ?? 0) + Number(getValue(duration, row.values) ?? 0))
    }
  }
  taskDurationCache.set(workspace, totals)
  return totals
}

export function entryValue(field: Field, entry: Entry, workspace: Workspace): Value {
  return field.type === 'taskDuration' ? taskDurations(workspace).get(entry.id) ?? 0 : getValue(field, entry.values)
}

export function durationText(minutes: number, format: DurationFormat = 'words') {
  const decimal = String(Number((minutes / 60).toFixed(2)))
  if (format === 'decimal') return decimal
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  const plural = new Intl.PluralRules('uk').select(hours)
  const unit = plural === 'one' ? 'година' : plural === 'few' ? 'години' : 'годин'
  const words = hours ? hours + ' ' + unit + (rest ? ' ' + rest + ' хв' : '') : rest + ' хв'
  return format === 'combined' ? words + ' (' + decimal + ')' : words
}

export function entryTitle(entry: Entry, workspace: Workspace) {
  const entity = workspace.entities.find(item => item.id === entry.entityId)
  const text = String(entry.values[entity?.definition.titleFieldId ?? ''] ?? '')
  return text.split('\n')[0] || 'Без назви'
}

export function displayValue(field: Field, value: Value, workspace: Workspace, timeZone?: ViewTimeZone | null): string {
  if (isBlank(value)) return '—'
  if (field.type === 'boolean') return value ? 'Позначено' : 'Без позначки'
  if (field.type === 'duration' || field.type === 'taskDuration') return durationText(Number(value), workspace.preferences.durationFormat)
  if (field.type === 'date' || field.type === 'dateTime') {
    const local = field.type === 'dateTime' && timeZone ? convertViewTime(String(value), timeZone) : String(value)
    if (local === null) return 'Час не конвертовано'
    const formatted = formatDateInput(local, workspace.preferences.use12HourClock)
    return field.type === 'dateTime' ? formatted.slice(0, 10) + ' · ' + formatted.slice(11) : formatted
  }
  if (field.type === 'relation' || field.type === 'multiRelation') {
    return (Array.isArray(value) ? value : [value]).map(id => {
      const record = workspace.records.find(item => item.id === id)
      return record ? entryTitle(record, workspace) : String(id)
    }).join(', ')
  }
  return String(value)
}

export function operatorOptions(type: FieldType): Operator[] {
  const result: Operator[] = type === 'multiRelation' ? ['includes'] : ['eq', 'neq']
  if (type === 'text' || type === 'longText' || type === 'url') result.push('contains')
  if (type === 'number' || type === 'duration' || type === 'taskDuration' || type === 'date' || type === 'dateTime') result.push('gt', 'lt')
  if (type === 'date' || type === 'dateTime') result.push('today')
  return [...result, 'empty', 'notEmpty']
}
export const needsFilterValue = (operator: Operator) => !['empty', 'notEmpty', 'today'].includes(operator)
export function filterField(field: Field, operator: Operator): Field {
  if (operator === 'contains') return { ...field, type: 'text' }
  if (field.type === 'duration' || field.type === 'taskDuration') return { ...field, type: 'number' }
  if (field.type === 'multiRelation') return { ...field, type: 'relation' }
  return field
}
function matches(value: Value, filter: Filter, localDate: string) {
  const target = filter.value ?? null
  switch (filter.operator) {
    case 'eq': return value === target
    case 'neq': return value !== target
    case 'contains': return typeof value === 'string' && value.toLocaleLowerCase('uk').includes(String(target).toLocaleLowerCase('uk'))
    case 'includes': return Array.isArray(value) && value.includes(String(target))
    case 'gt': return value != null && target != null && value > target
    case 'lt': return value != null && target != null && value < target
    case 'empty': return isBlank(value)
    case 'notEmpty': return !isBlank(value)
    case 'today': return typeof value === 'string' && value.slice(0, 10) === localDate
  }
}

export function matchesFilters(entry: Entry, filters: Filter[] | null | undefined, matchAny: boolean | undefined,
  byId: Map<string, Field>, workspace: Workspace, localDate: string) {
  const results = (filters ?? []).map(filter => {
    const field = byId.get(filter.fieldId)
    return field ? matches(entryValue(field, entry, workspace), filter, localDate) : false
  })
  return !results.length || (matchAny ? results.some(Boolean) : results.every(Boolean))
}

export function selectEntries(entity: Entity, view: View, search: string, workspace: Workspace, localDate: string) {
  const fields = entity.definition.fields
  const byId = new Map(fields.map(field => [field.id, field]))
  const query = search.trim().toLocaleLowerCase('uk')
  const entries = workspace.records.filter(entry => {
    if (entry.entityId !== entity.id) return false
    if (!matchesFilters(entry, view.filters, view.matchAny, byId, workspace, localDate)) return false
    return !query || fields.some(field =>
      displayValue(field, entryValue(field, entry, workspace), workspace, view.timeZone).toLocaleLowerCase('uk').includes(query))
  })
  const sort = view.sortBy ? byId.get(view.sortBy) : undefined
  if (sort) entries.sort((left, right) => {
    const a = entryValue(sort, left, workspace)
    const b = entryValue(sort, right, workspace)
    if (isBlank(a)) return isBlank(b) ? 0 : 1
    if (isBlank(b)) return -1
    const compare = typeof a === 'number' && typeof b === 'number' ? a - b :
      (sort.type === 'date' || sort.type === 'dateTime' ? String(a).localeCompare(String(b)) :
        displayValue(sort, a, workspace).localeCompare(displayValue(sort, b, workspace), 'uk', { numeric: true }))
    return view.descending ? -compare : compare
  })
  return entries
}

export type ReferenceGroup = { entityId: string; name: string; count: number }
export type DeleteReferences = { direct: ReferenceGroup[]; cascade: ReferenceGroup[]; limit: number }
export type DeleteOption = { mode: 'cascade' | 'replace'; replacementId?: string; expected: number }
export type DeleteResult = { deleted: string[]; updated: Entry[] }
