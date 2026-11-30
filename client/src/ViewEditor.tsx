import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { ValueInput } from './components'
import { RelationSelect } from './RelationSelect'
import { filterField, needsFilterValue, operators, operatorOptions } from './model'
import type { Field, Filter, Operator, View, Workspace } from './model'
import { timeZoneOptions } from './viewTimeZone'

export function ViewEditor({ view, change, fields, workspace }: {
  view: View; change: (view: View) => void; fields: Field[]; workspace: Workspace
}) {
  const filters = view.filters ?? []
  const timeZone = view.timeZone
  const setFilter = (index: number, filter: Filter) =>
    change({ ...view, filters: filters.map((item, position) => position === index ? filter : item) })
  function moveColumn(index: number, delta: number) {
    const columns = [...view.columns]
    const other = index + delta
    const [column] = columns.splice(index, 1)
    columns.splice(other, 0, column)
    change({ ...view, columns })
  }

  return <div className="editor-stack">
    <label>Назва подання<input required maxLength={120} value={view.name} onChange={event => change({ ...view, name: event.target.value })} /></label>
    {(timeZone || fields.some(field => field.type === 'dateTime')) && <section className="editor-section">
      <h3>Часові пояси</h3>
      <label className="checkbox-label">
        <input type="checkbox" checked={!!timeZone} onChange={event => {
          const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone
          change({ ...view, timeZone: event.target.checked ? { source: localZone, target: localZone } : null })
        }} /> Переводити час у цьому поданні
      </label>
      {timeZone && <div className="view-zone-fields">
        <div className="field-label"><span>Вихідний часовий пояс</span>
          <RelationSelect label="Вихідний часовий пояс" options={timeZoneOptions(timeZone.source)} value={timeZone.source}
            searchPlaceholder="Пошук часового поясу" required
            change={source => change({ ...view, timeZone: { ...timeZone, source: source ?? '' } })} />
        </div>
        <div className="field-label"><span>Цільовий часовий пояс</span>
          <RelationSelect label="Цільовий часовий пояс" options={timeZoneOptions(timeZone.target)} value={timeZone.target}
            searchPlaceholder="Пошук часового поясу" required
            change={target => change({ ...view, timeZone: { ...timeZone, target: target ?? '' } })} />
        </div>
      </div>}
      {timeZone && <p className="view-zone-hint">Вихідний пояс задає, як подання трактує збережений час. У таблиці видно час у цільовому поясі.</p>}
    </section>}
    <section className="editor-section">
      <h3>Колонки</h3>
      <div className="column-list">
        {view.columns.map((id, index) => {
          const field = fields.find(item => item.id === id)
          if (!field) return null
          return <div className="column-item" key={id}>
            <label className="checkbox-label"><input type="checkbox" checked onChange={() =>
              change({ ...view, columns: view.columns.filter(column => column !== id) })} />{field.name}</label>
            <button className="button icon ghost" type="button" disabled={index === 0} aria-label={'Вище: ' + field.name} onClick={() => moveColumn(index, -1)}><ArrowUp size={15} /></button>
            <button className="button icon ghost" type="button" disabled={index === view.columns.length - 1} aria-label={'Нижче: ' + field.name} onClick={() => moveColumn(index, 1)}><ArrowDown size={15} /></button>
          </div>
        })}
        {fields.filter(field => !view.columns.includes(field.id)).map(field => <div className="column-item" key={field.id}>
          <label className="checkbox-label"><input type="checkbox" checked={false}
            onChange={() => change({ ...view, columns: [...view.columns, field.id] })} />{field.name}</label>
        </div>)}
      </div>
    </section>
    <div className="form-row">
      <label>Групувати за<select value={view.groupBy ?? ''} onChange={event => change({ ...view, groupBy: event.target.value || null })}>
        <option value="">Без групування</option>
        {fields.map(field => <option key={field.id} value={field.id}>{field.name}</option>)}
      </select></label>
      <label>Сортувати за<select value={view.sortBy ?? ''} onChange={event => change({ ...view, sortBy: event.target.value || null })}>
        <option value="">За створенням</option>
        {fields.map(field => <option key={field.id} value={field.id}>{field.name}</option>)}
      </select></label>
      {view.sortBy && <label>Напрям<select value={String(view.descending ?? false)}
        onChange={event => change({ ...view, descending: event.target.value === 'true' })}>
        <option value="false">Зростання</option><option value="true">Спадання</option>
      </select></label>}
    </div>
    <section className="editor-section">
      <div className="section-heading"><h3>Фільтри</h3>
        <button type="button" className="button outline small" disabled={!fields.length}
          onClick={() => change({ ...view, filters: [...filters, { fieldId: fields[0].id, operator: 'notEmpty' }] })}><Plus size={15} /> Додати умову</button>
      </div>
      {filters.length > 1 && <label>Збіг умов<select value={view.matchAny ? 'any' : 'all'}
        onChange={event => change({ ...view, matchAny: event.target.value === 'any' })}>
        <option value="all">Усі умови</option><option value="any">Будь-яка умова</option>
      </select></label>}
      {filters.map((filter, index) => {
        const field = fields.find(item => item.id === filter.fieldId)
        if (!field) return null
        return <div className="rule-row" key={index}>
          <select aria-label="Поле фільтра" value={field.id} onChange={event => setFilter(index, { fieldId: event.target.value, operator: 'notEmpty' })}>
            {fields.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <select aria-label="Оператор фільтра" value={filter.operator} onChange={event => {
            const operator = event.target.value as Operator
            const value = field.type === 'boolean' && needsFilterValue(operator) ? false : null
            setFilter(index, { ...filter, operator, value })
          }}>
            {operatorOptions(field.type).map(op => <option key={op} value={op}>{operators[op]}</option>)}
          </select>
          {needsFilterValue(filter.operator) && <ValueInput field={{ ...filterField(field, filter.operator), required: true }}
            workspace={workspace} value={filter.value} onChange={value => setFilter(index, { ...filter, value })} />}
          <button type="button" className="button icon ghost danger" aria-label="Прибрати умову"
            onClick={() => change({ ...view, filters: filters.filter((_, position) => position !== index) })}><Trash2 size={16} /></button>
        </div>
      })}
    </section>
  </div>
}
