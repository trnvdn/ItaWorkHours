import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { FilterRows } from './FilterEditor'
import { aggregations, statBuckets, statWindows } from './model'
import type { Aggregation, Field, Stat, StatBucket, StatWindow, View, Workspace } from './model'
import { defaultStats, describeStat, fieldFits, isDateField, isNumericField, maxStats, needsField, newStat, supportsPer } from './stats'

function StatRow({ stat, index, count, fields, workspace, update, move, remove }: {
  stat: Stat; index: number; count: number; fields: Field[]; workspace: Workspace
  update: (patch: Partial<Stat>) => void; move: (delta: number) => void; remove: () => void
}) {
  const filters = stat.filters ?? []
  const dateFields = fields.filter(isDateField)
  const valueFields = fields.filter(field => fieldFits(stat.aggregation, field))
  const field = fields.find(item => item.id === stat.fieldId)
  const dated = stat.window !== 'all' || !!stat.per
  const numeric = needsField(stat.aggregation) && stat.aggregation !== 'distinct' && !!field && isNumericField(field)
  const label = (text: string) => text + ': ' + (stat.title || 'без назви')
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
      <label>Записи<select value={stat.scope} onChange={event => update({ scope: event.target.value as Stat['scope'] })}>
        <option value="view">Записи подання</option><option value="entity">Усі записи сутності</option>
      </select></label>
      <label>Функція<select value={stat.aggregation} onChange={event => setAggregation(event.target.value as Aggregation)}>
        {Object.entries(aggregations).map(([id, name]) => <option key={id} value={id}
          disabled={needsField(id as Aggregation) && !fields.some(item => fieldFits(id as Aggregation, item))}>{name}</option>)}
      </select></label>
      {needsField(stat.aggregation) && <label>Поле<select value={stat.fieldId ?? ''} onChange={event => update({ fieldId: event.target.value, format: null })}>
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
      {supportsPer(stat.aggregation) && <label>Усереднити<select value={stat.per ?? ''} onChange={event => {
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
  </fieldset>
}

export function StatsEditor({ view, fields, workspace, change }: {
  view: View; fields: Field[]; workspace: Workspace; change: (view: View) => void
}) {
  const stats = view.stats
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
        {stats ? <button type="button" className="button outline small" disabled={stats.length >= maxStats}
          onClick={() => set([...stats, newStat(fields)])}><Plus size={15} /> Додати показник</button>
          : <button type="button" className="button outline small" onClick={() => set(defaultStats(fields, view))}>Налаштувати показники</button>}
      </div>
    </div>
    {!stats && <p className="view-zone-hint">Панель підсумків показує типові показники. Натисни «Налаштувати показники», щоб змінити їх, вимкнути чи додати власні.</p>}
    {stats?.map((stat, index) => <StatRow key={stat.id} stat={stat} index={index} count={stats.length} fields={fields} workspace={workspace}
      update={patch => set(stats.map(item => item === stat ? { ...item, ...patch } : item))} move={delta => move(index, delta)}
      remove={() => set(stats.filter(item => item !== stat))} />)}
    {stats && !stats.length && <p className="view-zone-hint">Показників немає, панель підсумків для цього подання порожня.</p>}
  </section>
}
