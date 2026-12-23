import { aggregations, displayValue, durationText, entryValue, matchesFilters, newId, statBuckets, statWindows } from './model'
import type { Aggregation, Entry, Field, Filter, Stat, StatBucket, StatWindow, Value, View, Workspace } from './model'
import { ExprError, errorText, evaluate, normalizeName, parse, references } from './expression'
import type { Node } from './expression'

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

type ClassicResult = { value: Value; field?: Field; aggregation: Aggregation }

// null — показник не можна порахувати (немає поля або поля дати), на панелі «—».
function classicResult(stat: Stat, fields: Field[], entityRecords: Entry[], viewRecords: Entry[], workspace: Workspace, localDate: string): ClassicResult | null {
  const aggregation = stat.aggregation ?? 'count'
  const byId = new Map(fields.map(field => [field.id, field]))
  const field = stat.fieldId ? byId.get(stat.fieldId) : undefined
  const dateField = stat.dateFieldId ? byId.get(stat.dateFieldId) : undefined
  const dated = stat.window !== 'all' || !!stat.per
  if ((needsField(aggregation) && !field) || (dated && !dateField)) return null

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
    const totals = Array.from(buckets.values(), bucket => Number(aggregate(aggregation, field, bucket, workspace)))
    value = totals.length ? totals.reduce((sum, total) => sum + total, 0) / totals.length : null
  } else value = aggregate(aggregation, field, rows, workspace)
  return { value, field, aggregation }
}

const isDurationField = (field?: Field) => !!field && (field.type === 'duration' || field.type === 'taskDuration')

function classicText(stat: Stat, result: ClassicResult | null, workspace: Workspace) {
  if (!result || result.value == null) return '—'
  const { value, field, aggregation } = result
  if (typeof value === 'string' && field) return displayValue(field, value, workspace)
  const number = Number(value)
  const duration = stat.format === 'duration' || (!stat.format && isDurationField(field) && aggregation !== 'distinct')
  return duration ? durationText(Math.round(number), workspace.preferences.durationFormat) : String(Number(number.toFixed(2)))
}

export type StatDisplay = { text: string; error?: string }
type Analysis = { node?: Node; error?: string }

// Статичний розбір виразів подання: синтаксис, посилання на показники за назвою, цикли.
// Помилка в одному виразі поширюється на ті, що на нього посилаються.
export function analyzeExpressions(stats: Stat[]) {
  const byTitle = new Map<string, Stat[]>()
  for (const stat of stats) byTitle.set(normalizeName(stat.title), [...byTitle.get(normalizeName(stat.title)) ?? [], stat])
  const analysis = new Map<string, Analysis>()
  const targets = new Map<string, Stat[]>()
  for (const stat of stats) {
    if (stat.expression == null) continue
    const refs: Stat[] = []
    try {
      if (!stat.expression.trim()) throw new ExprError('Вираз порожній')
      const node = parse(stat.expression)
      for (const ref of references(node)) {
        const found = byTitle.get(normalizeName(ref.name))
        if (!found) throw new ExprError('Невідомий показник [' + ref.name.trim() + ']', ref.pos)
        if (found.length > 1) throw new ExprError('Назва [' + ref.name.trim() + '] неоднозначна: так названо кілька показників', ref.pos)
        refs.push(found[0])
      }
      analysis.set(stat.id, { node })
      targets.set(stat.id, refs)
    } catch (issue) {
      if (!(issue instanceof ExprError)) throw issue
      analysis.set(stat.id, { error: errorText(issue) })
    }
  }

  const state = new Map<string, 'open' | 'done'>()
  const path: Stat[] = []
  function visit(stat: Stat) {
    if (state.get(stat.id) === 'done' || !targets.has(stat.id)) return
    if (state.get(stat.id) === 'open') {
      const cycle = [...path.slice(path.indexOf(stat)), stat]
      const text = 'Циклічне посилання: ' + cycle.map(item => '[' + item.title.trim() + ']').join(' → ')
      for (const member of cycle) analysis.set(member.id, { error: text })
      return
    }
    state.set(stat.id, 'open')
    path.push(stat)
    for (const target of targets.get(stat.id) ?? []) visit(target)
    path.pop()
    state.set(stat.id, 'done')
  }
  for (const stat of stats) visit(stat)

  for (let changed = true; changed;) {
    changed = false
    for (const stat of stats) {
      if (!analysis.get(stat.id) || analysis.get(stat.id)!.error) continue
      const broken = (targets.get(stat.id) ?? []).find(target => analysis.get(target.id)?.error)
      if (!broken) continue
      analysis.set(stat.id, { error: 'Показник [' + broken.title.trim() + '] містить помилку' })
      changed = true
    }
  }
  return analysis
}

// Перша помилка у виразах, через яку подання не можна зберегти: увімкнений вираз із помилкою або порожній вираз.
export function expressionIssue(stats: Stat[]) {
  const analysis = analyzeExpressions(stats)
  const broken = stats.find(stat => stat.expression != null && analysis.get(stat.id)?.error && (stat.enabled || !stat.expression.trim()))
  return broken ? 'Виправте вираз показника «' + broken.title.trim() + '»: ' + analysis.get(broken.id)!.error : null
}

// Обчислювач показників подання з мемоізацією. Вирази рахуються в годинах; формат результату задає показник.
export function statEvaluator(stats: Stat[], fields: Field[], entityRecords: Entry[], viewRecords: Entry[], workspace: Workspace, localDate: string) {
  const analysis = analyzeExpressions(stats)
  const byTitle = new Map(stats.map(stat => [normalizeName(stat.title), stat]))
  const nonWorking = new Set(workspace.preferences.nonWorkingDays ?? [])
  const classics = new Map<string, ClassicResult | null>()
  const numbers = new Map<string, { value: number } | { error: ExprError }>()
  const classic = (stat: Stat) => {
    if (!classics.has(stat.id)) classics.set(stat.id, classicResult(stat, fields, entityRecords, viewRecords, workspace, localDate))
    return classics.get(stat.id)!
  }

  function compute(stat: Stat): number {
    const label = '[' + stat.title.trim() + ']'
    if (stat.expression != null) {
      const item = analysis.get(stat.id)!
      if (!item.node) throw new ExprError(item.error!)
      const value = evaluate(item.node, { localDate, nonWorking, resolve: (name, pos) => {
        try { return numberOf(byTitle.get(normalizeName(name))!) }
        catch (issue) { throw issue instanceof ExprError ? new ExprError('Показник [' + name.trim() + ']: ' + errorText(issue), pos) : issue }
      } })
      if (!Number.isFinite(value)) throw new ExprError('Результат не є числом')
      return value
    }
    const result = classic(stat)
    if (!result || result.value == null) throw new ExprError('Показник ' + label + ' не має значення')
    if (typeof result.value === 'string') throw new ExprError('Показник ' + label + ' — не число, його не можна використати у виразі')
    const number = Number(result.value)
    // Тривалості зберігаються в ХВИЛИНАХ, у виразах — у годинах.
    const duration = stat.format === 'duration' || (isDurationField(result.field) && result.aggregation !== 'distinct')
    return duration ? number / 60 : number
  }
  function numberOf(stat: Stat) {
    let cached = numbers.get(stat.id)
    if (!cached) {
      try { cached = { value: compute(stat) } }
      catch (issue) {
        if (!(issue instanceof ExprError)) throw issue
        cached = { error: issue }
      }
      numbers.set(stat.id, cached)
    }
    if ('error' in cached) throw cached.error
    return cached.value
  }

  return (stat: Stat): StatDisplay => {
    if (stat.expression == null) return { text: classicText(stat, classic(stat), workspace) }
    try { return { text: expressionText(numberOf(stat), stat.format, workspace) } }
    catch (issue) {
      if (issue instanceof ExprError) return { text: '—', error: errorText(issue) }
      throw issue
    }
  }
}

function expressionText(hours: number, format: Stat['format'], workspace: Workspace) {
  if (format === 'duration') {
    const minutes = Math.round(Math.abs(hours) * 60)
    return (hours < 0 && minutes > 0 ? '− ' : '') + durationText(minutes, workspace.preferences.durationFormat)
  }
  const text = String(Number(hours.toFixed(2)))
  return format === 'hours' ? text + ' год' : text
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
  if (stat.expression != null) return 'Вираз: ' + (stat.expression.trim() || 'порожній')
  const field = fields.find(item => item.id === stat.fieldId)
  const parts = [aggregations[stat.aggregation ?? 'count'] + (field ? '(' + field.name + ')' : '')]
  const filters = stat.filters ?? []
  if (filters.length) parts[0] += ' де ' + filters.map(filter => describeFilter(filter, fields, workspace)).join(stat.matchAny ? ' або ' : ' і ')
  const date = fields.find(item => item.id === stat.dateFieldId)
  if (stat.window !== 'all') parts.push(statWindows[stat.window] + (date ? ' (за ' + date.name + ')' : ''))
  if (stat.per) parts.push('в середньому ' + statBuckets[stat.per] + (date ? ' (за ' + date.name + ')' : ''))
  if (stat.scope === 'entity') parts.push('усі записи сутності')
  return parts.join(' · ')
}
