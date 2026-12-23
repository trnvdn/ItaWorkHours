import { useRef } from 'react'
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { FilterRows } from './FilterEditor'
import { aggregations, newId, selectEntries, statBuckets, statWindows, today } from './model'
import type { Aggregation, Field, Stat, StatBucket, StatWindow, View, Workspace } from './model'
import { analyzeExpressions, defaultStats, describeStat, fieldFits, isDateField, isNumericField, maxStats, needsField, newStat, statEvaluator, supportsPer } from './stats'
import type { StatDisplay } from './stats'
import { expressionFunctions, normalizeName } from './expression'

function ExpressionBody({ stat, stats, error, preview, update, label }: {
  stat: Stat; stats: Stat[]; error?: string; preview: StatDisplay; update: (patch: Partial<Stat>) => void; label: (text: string) => string
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  const names = stats.filter(item => item !== stat && item.title.trim())
  function insert(text: string) {
    const area = input.current
    const value = stat.expression ?? ''
    const start = area?.selectionStart ?? value.length
    const end = area?.selectionEnd ?? value.length
    update({ expression: value.slice(0, start) + text + value.slice(end) })
    const caret = start + text.length - (text.endsWith('()') ? 1 : 0)
    requestAnimationFrame(() => { area?.focus(); area?.setSelectionRange(caret, caret) })
  }
  return <>
    <div className="form-row">
      <label>Формат результату<select value={stat.format ?? 'number'} onChange={event => update({ format: event.target.value as Stat['format'] })}>
        <option value="number">Число</option><option value="duration">Тривалість</option><option value="hours">Години (з написом «год»)</option>
      </select></label>
    </div>
    <label>Вираз<textarea ref={input} className="code-editor" rows={3} maxLength={500} spellCheck={false} aria-label={label('Вираз')}
      aria-invalid={!!error || undefined} value={stat.expression ?? ''} onChange={event => update({ expression: event.target.value })}
      placeholder="workdays() * 8 - [Відпрацьовано за місяць]" /></label>
    {error ? <p className="palette-warning" role="status">{error}</p>
      : <p className="view-zone-hint stat-preview">Результат: <strong>{preview.error ?? preview.text}</strong></p>}
    {!!names.length && <div className="stat-actions" aria-label="Показники, на які можна посилатися">
      {names.map(item => <button type="button" key={item.id} className="button outline small" title="Вставити посилання на показник"
        onClick={() => insert('[' + item.title.trim() + ']')}>[{item.title.trim()}]</button>)}
    </div>}
    <details className="stat-help">
      <summary>Функції та правила</summary>
      <ul className="view-zone-hint">
        {expressionFunctions.map(([signature, text, snippet]) => <li key={signature}>
          <button type="button" className="button ghost small" onClick={() => insert(snippet)}>{signature}</button> — {text}</li>)}
        <li>Посилання на інший показник цього подання: [Назва] (регістр не важливий; показник може бути вимкненим). Тривалості у виразах — у годинах.</li>
        <li>Дробове число: 7,5 або 7.5. Аргументи розділяй «;» або комою з пробілом: кома між цифрами без пробілу — десяткова.</li>
        <li>Вихідні (сб, нд) і дні зі списку «Неробочі дні» в налаштуваннях не рахуються робочими.</li>
      </ul>
    </details>
  </>
}

function StatRow({ stat, stats, index, count, fields, workspace, error, preview, update, move, remove }: {
  stat: Stat; stats: Stat[]; index: number; count: number; fields: Field[]; workspace: Workspace; error?: string; preview: StatDisplay
  update: (patch: Partial<Stat>) => void; move: (delta: number) => void; remove: () => void
}) {
  const selected = stat.aggregation ?? 'count'
  const filters = stat.filters ?? []
  const dateFields = fields.filter(isDateField)
  const valueFields = fields.filter(field => fieldFits(selected, field))
  const field = fields.find(item => item.id === stat.fieldId)
  const dated = stat.window !== 'all' || !!stat.per
  const numeric = needsField(selected) && selected !== 'distinct' && !!field && isNumericField(field)
  const label = (text: string) => text + ': ' + (stat.title || 'без назви')
  function setKind(expression: boolean) {
    if (expression) update({ expression: stat.expression ?? '', aggregation: null, fieldId: null, dateFieldId: null, per: null, filters: null, matchAny: false, scope: 'view', window: 'all', format: 'number' })
    else {
      const { aggregation, fieldId, format } = newStat(fields)
      update({ expression: null, aggregation, fieldId, format })
    }
  }
  function setAggregation(aggregation: Aggregation) {
    const fit = fields.find(item => item.id === stat.fieldId && fieldFits(aggregation, item)) ?? fields.find(item => fieldFits(aggregation, item))
    update({ aggregation, fieldId: needsField(aggregation) ? fit?.id ?? null : null, format: null, per: supportsPer(aggregation) ? stat.per : null })
  }
  return <fieldset className="stat-item" data-disabled={!stat.enabled || undefined}>
    <div className="stat-head">
      <input type="checkbox" aria-label={label('Показувати')} checked={stat.enabled} onChange={event => update({ enabled: event.target.checked })} />
      <input aria-label={label('Назва показника')} required maxLength={120} value={stat.title} onChange={event => update({ title: event.target.value })} />
      <button className="button icon ghost" type="button" disabled={index === 0} aria-label={label('Вище')} onClick={() => move(-1)}><ArrowUp size={15} /></button>
      <button className="button icon ghost" type="button" disabled={index === count - 1} aria-label={label('Нижче')} onClick={() => move(1)}><ArrowDown size={15} /></button>
      <button className="button icon ghost danger" type="button" aria-label={label('Прибрати показник')} onClick={remove}><Trash2 size={16} /></button>
    </div>
    <div className="form-row">
      <label>Тип показника<select value={stat.expression == null ? 'aggregation' : 'expression'} onChange={event => setKind(event.target.value === 'expression')}>
        <option value="aggregation">Агрегація</option><option value="expression">Вираз</option>
      </select></label>
    </div>
    {stat.expression != null ? <ExpressionBody stat={stat} stats={stats} error={error} preview={preview} update={update} label={label} /> : <>
      <div className="form-row">
        <label>Записи<select value={stat.scope} onChange={event => update({ scope: event.target.value as Stat['scope'] })}>
          <option value="view">Записи подання</option><option value="entity">Усі записи сутності</option>
        </select></label>
        <label>Функція<select value={selected} onChange={event => setAggregation(event.target.value as Aggregation)}>
          {Object.entries(aggregations).map(([id, name]) => <option key={id} value={id}
            disabled={needsField(id as Aggregation) && !fields.some(item => fieldFits(id as Aggregation, item))}>{name}</option>)}
        </select></label>
        {needsField(selected) && <label>Поле<select value={stat.fieldId ?? ''} onChange={event => update({ fieldId: event.target.value, format: null })}>
          {valueFields.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>}
        {numeric && <label>Формат<select value={stat.format ?? ''} onChange={event => update({ format: (event.target.value || null) as Stat['format'] })}>
          <option value="">Авто</option><option value="number">Число</option><option value="duration">Тривалість</option>
        </select></label>}
      </div>
      <div className="form-row">
        <label>Період<select value={stat.window} onChange={event => {
          const window = event.target.value as StatWindow
          update({ window, dateFieldId: window !== 'all' || stat.per ? stat.dateFieldId ?? dateFields[0]?.id : stat.dateFieldId })
        }}>
          {Object.entries(statWindows).map(([id, name]) => <option key={id} value={id} disabled={id !== 'all' && !dateFields.length}>{name}</option>)}
        </select></label>
        {supportsPer(selected) && <label>Усереднити<select value={stat.per ?? ''} onChange={event => {
          const per = (event.target.value || null) as StatBucket | null
          update({ per, dateFieldId: per || stat.window !== 'all' ? stat.dateFieldId ?? dateFields[0]?.id : stat.dateFieldId })
        }}>
          <option value="">Без усереднення</option>
          {Object.entries(statBuckets).map(([id, name]) => <option key={id} value={id} disabled={!dateFields.length}>Середнє {name}</option>)}
        </select></label>}
        {dated && <label>Поле дати<select value={stat.dateFieldId ?? ''} onChange={event => update({ dateFieldId: event.target.value })}>
          {dateFields.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>}
      </div>
      <div className="section-heading"><h4>Умови</h4>
        <button type="button" className="button outline small" disabled={!fields.length} aria-label={label('Додати умову')}
          onClick={() => update({ filters: [...filters, { fieldId: fields[0].id, operator: 'notEmpty' }] })}><Plus size={15} /> Додати умову</button>
      </div>
      {filters.length > 1 && <label>Збіг умов<select value={stat.matchAny ? 'any' : 'all'}
        onChange={event => update({ matchAny: event.target.value === 'any' })}>
        <option value="all">Усі умови</option><option value="any">Будь-яка умова</option>
      </select></label>}
      <FilterRows filters={filters} fields={fields} workspace={workspace} change={next => update({ filters: next })} />
      <p className="view-zone-hint stat-preview">{describeStat(stat, fields, workspace)}</p>
    </>}
  </fieldset>
}

const deficitTitle = 'Відпрацьовано за місяць'

export function StatsEditor({ view, entityId, fields, workspace, change }: {
  view: View; entityId: string; fields: Field[]; workspace: Workspace; change: (view: View) => void
}) {
  const stats = view.stats
  const entity = workspace.entities.find(item => item.id === entityId)
  const localDate = today()
  const analysis = analyzeExpressions(stats ?? [])
  const display = stats && entity
    ? statEvaluator(stats, fields, workspace.records.filter(entry => entry.entityId === entityId), selectEntries(entity, view, '', workspace, localDate), workspace, localDate)
    : null
  const duration = fields.find(field => field.type === 'duration')
  const dateField = fields.find(isDateField)
  const hasHelper = !!stats?.some(item => normalizeName(item.title) === normalizeName(deficitTitle))
  function addDeficit() {
    // Усі записи сутності: пошук і фільтри подання не мають впливати на відпрацьовані години.
    const helper: Stat = { id: newId(), title: deficitTitle, enabled: false, aggregation: 'sum', fieldId: duration!.id, scope: 'entity', window: 'month', dateFieldId: dateField!.id, format: 'duration' }
    const deficit: Stat = { id: newId(), title: 'Дефіцит годин за місяць', enabled: true, scope: 'view', window: 'all', format: 'duration', expression: 'workdays() * 8 - [' + deficitTitle + ']' }
    set([...stats!, ...hasHelper ? [] : [helper], deficit])
  }
  const set = (next: Stat[] | null) => change({ ...view, stats: next })
  function move(index: number, delta: number) {
    const next = [...stats!]
    const [item] = next.splice(index, 1)
    next.splice(index + delta, 0, item)
    set(next)
  }
  return <section className="editor-section">
    <div className="section-heading"><h3>Статистика</h3>
      <div className="stat-actions">
        {stats && <button type="button" className="button outline small" onClick={() => set(null)}><RotateCcw size={15} /> Типова панель</button>}
        {stats && <button type="button" className="button outline small" disabled={!duration || !dateField || stats.length + (hasHelper ? 1 : 2) > maxStats}
          title="Додає прихований показник «Відпрацьовано за місяць» і вираз workdays() * 8 - [Відпрацьовано за місяць]" onClick={addDeficit}>Шаблон: дефіцит годин</button>}
        {stats ? <button type="button" className="button outline small" disabled={stats.length >= maxStats}
          onClick={() => set([...stats, newStat(fields)])}><Plus size={15} /> Додати показник</button>
          : <button type="button" className="button outline small" onClick={() => set(defaultStats(fields, view))}>Налаштувати показники</button>}
      </div>
    </div>
    {!stats && <p className="view-zone-hint">Панель підсумків показує типові показники. Натисни «Налаштувати показники», щоб змінити їх, вимкнути чи додати власні.</p>}
    {stats?.map((stat, index) => <StatRow key={stat.id} stat={stat} stats={stats} index={index} count={stats.length} fields={fields} workspace={workspace}
      error={analysis.get(stat.id)?.error} preview={display!(stat)}
      update={patch => set(stats.map(item => item === stat ? { ...item, ...patch } : item))} move={delta => move(index, delta)}
      remove={() => set(stats.filter(item => item !== stat))} />)}
    {stats && !stats.length && <p className="view-zone-hint">Показників немає, панель підсумків для цього подання порожня.</p>}
  </section>
}
