import { useState } from 'react'
import { ArrowDown, ArrowUp, Paintbrush, Plus } from 'lucide-react'
import { FilterRows } from './FilterEditor'
import { StatsEditor } from './StatsEditor'
import { RelationSelect } from './RelationSelect'
import type { Field, View, Workspace } from './model'
import { timeZoneOptions } from './viewTimeZone'
import { appearancePalette, defaultAppearance } from './appearance'
import { columnAligns, columnAttrs, columnContrast, hasColumnStyle, minColumnContrast } from './columnStyle'
import type { ColumnAlign, ColumnStyle } from './columnStyle'

function ColorChoice({ label, value, fallback, change }: {
  label: string; value?: string | null; fallback: string; change: (value: string | null) => void
}) {
  return <div className="color-choice">
    <label className="checkbox-label"><input type="checkbox" checked={!!value}
      onChange={event => change(event.target.checked ? fallback : null)} />{label}</label>
    {value && <input type="color" aria-label={label} value={value} onChange={event => change(event.target.value)} />}
  </div>
}

export function ViewEditor({ view, entityId, change, fields, workspace }: {
  view: View; entityId: string; change: (view: View) => void; fields: Field[]; workspace: Workspace
}) {
  const filters = view.filters ?? []
  const timeZone = view.timeZone
  const palette = appearancePalette(workspace.preferences.appearance ?? defaultAppearance)
  const [styling, setStyling] = useState<string | null>(null)
  function setStyle(id: string, patch: Partial<ColumnStyle>) {
    const styles = { ...view.columnStyles, [id]: { ...view.columnStyles?.[id], ...patch } }
    if (!hasColumnStyle(styles[id])) delete styles[id]
    change({ ...view, columnStyles: Object.keys(styles).length ? styles : null })
  }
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
          const style = view.columnStyles?.[id]
          const open = styling === id
          return <div key={id}><div className="column-item">
            <label className="checkbox-label"><input type="checkbox" checked onChange={() =>
              change({ ...view, columns: view.columns.filter(column => column !== id) })} />{field.name}</label>
            <button className={'button icon ghost' + (hasColumnStyle(style) ? ' styled' : '')} type="button" aria-expanded={open}
              aria-label={'Стиль колонки: ' + field.name} title="Стиль колонки" onClick={() => setStyling(open ? null : id)}><Paintbrush size={15} /></button>
            <button className="button icon ghost" type="button" disabled={index === 0} aria-label={'Вище: ' + field.name} onClick={() => moveColumn(index, -1)}><ArrowUp size={15} /></button>
            <button className="button icon ghost" type="button" disabled={index === view.columns.length - 1} aria-label={'Нижче: ' + field.name} onClick={() => moveColumn(index, 1)}><ArrowDown size={15} /></button>
          </div>
          {open && <div className="column-style" role="group" aria-label={'Стиль колонки ' + field.name}>
            <div className="column-style-toggles">
              <button type="button" className="button outline small" aria-pressed={!!style?.bold}
                onClick={() => setStyle(id, { bold: !style?.bold })}><strong>Ж</strong> Жирний</button>
              <button type="button" className="button outline small" aria-pressed={!!style?.italic}
                onClick={() => setStyle(id, { italic: !style?.italic })}><em>К</em> Курсив</button>
              <label className="column-style-align">Вирівнювання<select value={style?.align ?? ''}
                onChange={event => setStyle(id, { align: (event.target.value || null) as ColumnAlign | null })}>
                <option value="">Типове</option>
                {Object.entries(columnAligns).map(([align, label]) => <option key={align} value={align}>{label}</option>)}
              </select></label>
            </div>
            <div className="column-style-colors">
              <ColorChoice label="Колір тексту" value={style?.color} fallback={palette.ink} change={color => setStyle(id, { color })} />
              <ColorChoice label="Колір фону" value={style?.background} fallback={palette.sheet} change={background => setStyle(id, { background })} />
            </div>
            <div className="column-style-preview">
              <span className="column-sample" {...columnAttrs(style, 'head', palette)}>Приклад тексту 12:30</span>
              <button type="button" className="button outline small" disabled={!hasColumnStyle(style)}
                onClick={() => setStyle(id, { bold: false, italic: false, color: null, background: null, align: null })}>Скинути стиль</button>
            </div>
            {style?.color && columnContrast(style, palette) < minColumnContrast &&
              <p className="palette-warning" role="status">Контраст кольору тексту й фону нижчий за 3:1, тому колір тексту не застосовується. Виберіть контрастніший колір.</p>}
            {style && (style.color || style.background) && columnContrast(style, palette) >= minColumnContrast && columnContrast(style, palette) < 4.5 &&
              <p className="palette-warning" role="status">Колір тексту й фону мають низький контраст — текст може бути нечитабельним.</p>}
          </div>}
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
      <FilterRows filters={filters} fields={fields} workspace={workspace} change={next => change({ ...view, filters: next })} />
    </section>
    <StatsEditor view={view} entityId={entityId} fields={fields} workspace={workspace} change={change} />
  </div>
}
