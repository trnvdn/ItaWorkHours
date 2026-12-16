import { aggregations, displayValue, durationText, entryValue, matchesFilters, newId, statBuckets, statWindows } from './model'
import type { Aggregation, Entry, Field, Filter, Stat, StatBucket, StatWindow, Value, View, Workspace } from './model'

export const maxStats = 12
export const isNumericField = (field: Field) => field.type === 'number' || field.type === 'duration' || field.type === 'taskDuration'
export const isDateField = (field: Field) => field.type === 'date' || field.type === 'dateTime'
export const needsField = (aggregation: Aggregation) => aggregation !== 'count'
export const supportsPer = (aggregation: Aggregation) => aggregation === 'count' || aggregation === 'sum'

export function fieldFits(aggregation: Aggregation, field: Field) {
  if (aggregation === 'sum' || aggregation === 'avg') return isNumericField(field)
  if (aggregation === 'min' || aggregation === 'max') return isNumericField(field) || isDateField(field)
  return aggregation === 'distinct'
}

// Типовий набір повторює вбудовану панель: усього записів, у поданні, тривалість (або групи).
export function defaultStats(fields: Field[], view: View): Stat[] {
  const base = { enabled: true, scope: 'view', window: 'all' } as const
  const stats: Stat[] = [
    { ...base, id: newId(), title: 'Усього записів', aggregation: 'count', scope: 'entity' },
    { ...base, id: newId(), title: 'У поданні', aggregation: 'count' },
  ]
  const duration = fields.find(field => field.type === 'duration')
  if (duration) stats.push({ ...base, id: newId(), title: 'Загальна тривалість', aggregation: 'sum', fieldId: duration.id, format: 'duration' })
  else if (fields.some(field => field.id === view.groupBy))
    stats.push({ ...base, id: newId(), title: 'Групи в поданні', aggregation: 'distinct', fieldId: view.groupBy })
  return stats
}

export const newStat = (fields: Field[]): Stat => {
  const duration = fields.find(field => field.type === 'duration')
  return duration
    ? { id: newId(), title: 'Нова статистика', enabled: true, aggregation: 'sum', fieldId: duration.id, scope: 'view', window: 'all', format: 'duration' }
    : { id: newId(), title: 'Нова статистика', enabled: true, aggregation: 'count', scope: 'view', window: 'all' }
}

function weekStart(date: string) {
  const day = new Date(date + 'T00:00:00Z')
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7)
  return day.toISOString().slice(0, 10)
}
const bucketKey = (bucket: StatBucket, date: string) => bucket === 'day' ? date : bucket === 'week' ? weekStart(date) : date.slice(0, 7)
function inWindow(window: StatWindow, date: string, localDate: string) {
  if (window === 'all') return true
  if (window === 'today') return date === localDate
  if (window === 'week') return weekStart(date) === weekStart(localDate)
  return date.slice(0, window === 'month' ? 7 : 4) === localDate.slice(0, window === 'month' ? 7 : 4)
}

function aggregate(aggregation: Aggregation, field: Field | undefined, rows: Entry[], workspace: Workspace): Value {
  if (aggregation === 'count') return rows.length
  if (!field) return null
  const values = rows.map(row => entryValue(field, row, workspace)).filter(value => value != null && value !== '')
  if (aggregation === 'distinct')
    return new Set(values.map(value => JSON.stringify(Array.isArray(value) ? [...value].sort() : value))).size
  if (isDateField(field)) {
    const texts = values.map(String).sort()
    return texts.length ? (aggregation === 'min' ? texts[0] : texts[texts.length - 1]) : null
  }
  const numbers = values.map(Number)
  if (aggregation === 'sum') return numbers.reduce((sum, value) => sum + value, 0)
  if (!numbers.length) return null
  if (aggregation === 'avg') return numbers.reduce((sum, value) => sum + value, 0) / numbers.length
  return aggregation === 'min' ? Math.min(...numbers) : Math.max(...numbers)
}

export function statText(stat: Stat, fields: Field[], entityRecords: Entry[], viewRecords: Entry[], workspace: Workspace, localDate: string) {
  const byId = new Map(fields.map(field => [field.id, field]))
  const field = stat.fieldId ? byId.get(stat.fieldId) : undefined
  const dateField = stat.dateFieldId ? byId.get(stat.dateFieldId) : undefined
  const dated = stat.window !== 'all' || !!stat.per
  if ((needsField(stat.aggregation) && !field) || (dated && !dateField)) return '—'

  let rows = (stat.scope === 'entity' ? entityRecords : viewRecords)
    .filter(entry => matchesFilters(entry, stat.filters, stat.matchAny, byId, workspace, localDate))
  const dates = new Map<Entry, string>()
  if (dated && dateField) {
    rows = rows.filter(entry => {
      const value = entryValue(dateField, entry, workspace)
      if (typeof value !== 'string') return false
      dates.set(entry, value.slice(0, 10))
      return inWindow(stat.window, value.slice(0, 10), localDate)
    })
  }

  let value: Value
  if (stat.per) {
    const buckets = new Map<string, Entry[]>()
    for (const entry of rows) {
      const key = bucketKey(stat.per, dates.get(entry)!)
      buckets.set(key, [...buckets.get(key) ?? [], entry])
    }
    const totals = Array.from(buckets.values(), bucket => Number(aggregate(stat.aggregation, field, bucket, workspace)))
    value = totals.length ? totals.reduce((sum, total) => sum + total, 0) / totals.length : null
  } else value = aggregate(stat.aggregation, field, rows, workspace)

  if (value == null) return '—'
  if (typeof value === 'string' && field) return displayValue(field, value, workspace)
  const number = Number(value)
  const duration = stat.format === 'duration' ||
    (!stat.format && !!field && (field.type === 'duration' || field.type === 'taskDuration') && stat.aggregation !== 'distinct')
  return duration ? durationText(Math.round(number), workspace.preferences.durationFormat) : String(Number(number.toFixed(2)))
}

const operatorSigns: Record<Filter['operator'], string> = {
  eq: '=', neq: '≠', contains: 'містить', includes: 'містить запис', gt: '>', lt: '<',
  empty: 'порожнє', notEmpty: 'заповнене', today: 'сьогодні',
}

function describeFilter(filter: Filter, fields: Field[], workspace: Workspace) {
  const field = fields.find(item => item.id === filter.fieldId)
  if (!field) return 'невідоме поле'
  const sign = operatorSigns[filter.operator]
  if (['empty', 'notEmpty', 'today'].includes(filter.operator)) return field.name + ' ' + sign
  const value = field.type === 'boolean' ? (filter.value ? 'Так' : 'Ні')
    : filter.operator === 'contains' ? '«' + String(filter.value ?? '') + '»' : displayValue(field, filter.value ?? null, workspace)
  return field.name + ' ' + sign + ' ' + value
}

// Людиночитний запис формули, наприклад «Сума(Тривалість) де Передано в ITA = Ні · Поточний місяць (за Початок)».
export function describeStat(stat: Stat, fields: Field[], workspace: Workspace) {
  const field = fields.find(item => item.id === stat.fieldId)
  const parts = [aggregations[stat.aggregation] + (field ? '(' + field.name + ')' : '')]
  const filters = stat.filters ?? []
  if (filters.length) parts[0] += ' де ' + filters.map(filter => describeFilter(filter, fields, workspace)).join(stat.matchAny ? ' або ' : ' і ')
  const date = fields.find(item => item.id === stat.dateFieldId)
  if (stat.window !== 'all') parts.push(statWindows[stat.window] + (date ? ' (за ' + date.name + ')' : ''))
  if (stat.per) parts.push('в середньому ' + statBuckets[stat.per] + (date ? ' (за ' + date.name + ')' : ''))
  if (stat.scope === 'entity') parts.push('усі записи сутності')
  return parts.join(' · ')
}
