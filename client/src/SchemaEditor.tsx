import { useState } from 'react'
import { Braces, ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react'
import { ActionEditor } from './ActionEditor'
import { copyFieldFor } from './clipboard'
import { ErrorNotice, Modal } from './components'
import { fieldTypes, iconLabels, newId } from './model'
import type { Definition, Entity, Field, FieldType, SmartButton, Workspace } from './model'

export function SchemaEditor({ entity, workspace, close, save }: {
  entity: Entity; workspace: Workspace; close: () => void; save: (definition: Definition) => Promise<void>
}) {
  const [definition, setDefinition] = useState(entity.definition)
  const [tab, setTab] = useState<'fields' | 'buttons' | 'json'>('fields')
  const [json, setJson] = useState('')
  const [openField, setOpenField] = useState<string | null>(null)
  const [openButton, setOpenButton] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const targets = workspace.entities.map(item => ({ id: item.id, name: item.definition.name }))
  if (!targets.some(item => item.id === entity.id)) targets.push({ id: entity.id, name: definition.name || 'Ця сутність' })

  function changeField(id: string, update: Partial<Field>) {
    setDefinition(current => ({ ...current, fields: current.fields.map(field => field.id === id ? { ...field, ...update } : field) }))
  }
  function removeField(id: string) {
    setDefinition(current => ({
      ...current,
      fields: current.fields.filter(field => field.id !== id),
      copyFieldId: current.copyFieldId === id ? null : current.copyFieldId,
      cardCopyFieldId: current.cardCopyFieldId === id ? null : current.cardCopyFieldId,
      views: current.views.map(view => {
        const columns = view.columns.filter(column => column !== id)
        return {
          ...view, columns: columns.length ? columns : [current.titleFieldId],
          groupBy: view.groupBy === id ? null : view.groupBy, sortBy: view.sortBy === id ? null : view.sortBy,
          filters: (view.filters ?? []).filter(filter => filter.fieldId !== id),
          stats: view.stats?.filter(stat => stat.fieldId !== id && stat.dateFieldId !== id)
            .map(stat => ({ ...stat, filters: stat.filters?.filter(filter => filter.fieldId !== id) })),
          columnStyles: view.columnStyles && Object.fromEntries(Object.entries(view.columnStyles).filter(([column]) => column !== id)),
        }
      }),
    }))
  }
  function switchTab(next: typeof tab) {
    try {
      if (tab === 'json') {
        const parsed = JSON.parse(json) as Definition
        if (!parsed || !Array.isArray(parsed.fields) || !Array.isArray(parsed.views) || !Array.isArray(parsed.buttons) ||
            parsed.fields.some(field => !field || typeof field.id !== 'string') ||
            parsed.views.some(view => !view || !Array.isArray(view.columns)) ||
            parsed.buttons.some(button => !button || !Array.isArray(button.assignments) || button.assignments.some(item => !item)))
          throw new Error('JSON має містити коректні масиви fields, views і buttons.')
        setDefinition(parsed)
      }
      if (next === 'json') setJson(JSON.stringify(definition, null, 2))
      setTab(next)
      setError('')
    } catch (issue) { setError((issue as Error).message) }
  }

  async function submit() {
    setBusy(true)
    setError('')
    try { await save(tab === 'json' ? JSON.parse(json) as Definition : definition) }
    catch (issue) { setError((issue as Error).message); setBusy(false) }
  }

  return <Modal title={entity.version ? 'Налаштування сутності' : 'Нова сутність'} close={() => { if (!busy) close() }} wide>
    <form onSubmit={event => { event.preventDefault(); void submit() }}>
      <div className="modal-body editor-stack">
        <nav className="editor-tabs" aria-label="Редактор сутності">
          <button type="button" className={tab === 'fields' ? 'selected' : ''} onClick={() => switchTab('fields')}>Поля</button>
          <button type="button" className={tab === 'buttons' ? 'selected' : ''} onClick={() => switchTab('buttons')}>Розумні кнопки</button>
          <button type="button" className={tab === 'json' ? 'selected' : ''} onClick={() => switchTab('json')}><Braces size={15} /> JSON</button>
        </nav>
        <ErrorNotice error={error} />
        {tab === 'json' && <label>Декларативна схема<textarea spellCheck={false} className="code-editor" rows={18} value={json}
          onChange={event => setJson(event.target.value)} /></label>}
        {tab === 'fields' && <>
          <div className="form-row">
            <label>Назва сутності<input required maxLength={120} value={definition.name}
              onChange={event => setDefinition({ ...definition, name: event.target.value })} /></label>
            <label>Назва одного запису<input required maxLength={120} value={definition.singular}
              onChange={event => setDefinition({ ...definition, singular: event.target.value })} /></label>
            <label>Іконка<select value={definition.icon} onChange={event => setDefinition({ ...definition, icon: event.target.value })}>
              {Object.entries(iconLabels).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select></label>
          </div>
          <label>Поле назви запису<select required value={definition.titleFieldId} onChange={event => {
            const titleFieldId = event.target.value
            setDefinition({ ...definition, titleFieldId })
          }}>
            {definition.fields.filter(field => field.type === 'text' || field.type === 'longText').map(field =>
              <option key={field.id} value={field.id}>{field.name}</option>)}
          </select></label>
          <div className="form-row">
            {([['copyFieldId', 'Поле для копіювання з рядка (Ctrl+C)', 'row'], ['cardCopyFieldId', 'Поле для копіювання з картки', 'card']] as const).map(([key, label, place]) =>
              <label key={key}>{label}<select value={definition[key] ?? ''}
                onChange={event => setDefinition({ ...definition, [key]: event.target.value || null })}>
                <option value="">За замовчуванням ({copyFieldFor({ ...entity, definition: { ...definition, [key]: null } }, place)?.name})</option>
                {definition.fields.filter(field => field.type !== 'duration' && field.type !== 'taskDuration').map(field =>
                  <option key={field.id} value={field.id}>{field.name}</option>)}
              </select></label>)}
          </div>
          <div className="section-heading"><h3>Поля</h3>
            <button type="button" className="button outline small" onClick={() => {
              const id = newId()
              setDefinition({ ...definition, fields: [...definition.fields, { id, name: '', type: 'text' }] })
              setOpenField(id)
            }}><Plus size={15} /> Додати поле</button></div>
          <div className="config-list">
            {definition.fields.map(field => {
              const expanded = field.id === openField
              const isTitle = definition.titleFieldId === field.id
              const times = definition.fields.filter(item => item.type === 'dateTime')
              return <section className="config-item" key={field.id}>
                <button className="config-toggle" type="button" aria-expanded={expanded}
                  onClick={() => setOpenField(expanded ? null : field.id)}>
                  <strong>{field.name || 'Нове поле'}</strong><span>{fieldTypes[field.type]}</span>
                  {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                </button>
                {expanded && <div className="config-detail editor-stack">
                  <div className="form-row">
                    <label>Назва поля<input required maxLength={120} value={field.name} onChange={event => changeField(field.id, { name: event.target.value })} /></label>
                    <label>Тип поля<select value={field.type} onChange={event => {
                      const type = event.target.value as FieldType
                      changeField(field.id, { type, required: type === 'duration' || type === 'taskDuration' ? false : field.required,
                        options: null, targetEntityId: null, startFieldId: null, endFieldId: null })
                    }}>
                      {Object.entries(fieldTypes).filter(([type]) => !isTitle || type === 'text' || type === 'longText')
                        .map(([type, name]) => <option value={type} key={type}>{name}</option>)}
                    </select></label>
                  </div>
                  {field.type === 'select' && <label>Варіанти (по одному на рядок)<textarea rows={4} required
                    value={(field.options ?? []).join('\n')} onChange={event => changeField(field.id, { options: event.target.value.split('\n') })} /></label>}
                  {(field.type === 'relation' || field.type === 'multiRelation') && <label>Пов’язана сутність<select required
                    value={field.targetEntityId ?? ''} onChange={event => changeField(field.id, { targetEntityId: event.target.value })}>
                    <option value="">Виберіть…</option>
                    {targets.map(target => <option key={target.id} value={target.id}>{target.name}</option>)}
                  </select></label>}
                  {field.type === 'duration' && <div className="form-row">
                    <label>Поле початку<select required value={field.startFieldId ?? ''} onChange={event => changeField(field.id, { startFieldId: event.target.value })}>
                      <option value="">Виберіть…</option>{times.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select></label>
                    <label>Поле кінця<select required value={field.endFieldId ?? ''} onChange={event => changeField(field.id, { endFieldId: event.target.value })}>
                      <option value="">Виберіть…</option>{times.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select></label>
                  </div>}
                  <div className="section-heading">
                    {!isTitle && field.type !== 'relation' && field.type !== 'multiRelation' && field.type !== 'duration' && field.type !== 'taskDuration' && field.type !== 'boolean' && <label className="checkbox-label">
                      <input type="checkbox" checked={!!field.required}
                        onChange={event => changeField(field.id, { required: event.target.checked })} /> Обов’язкове поле</label>}
                    {!isTitle && <button className="button ghost small danger push-right" type="button" onClick={() => removeField(field.id)}><Trash2 size={15} /> Прибрати поле</button>}
                  </div>
                </div>}
              </section>
            })}
          </div>
        </>}
        {tab === 'buttons' && <>
          <div className="section-heading"><h3>Кнопки для записів</h3>
            <button className="button outline small" type="button" onClick={() => {
              const button: SmartButton = { id: newId(), name: '', action: 'create', targetEntityId: entity.id, assignments: [] }
              setDefinition({ ...definition, buttons: [...definition.buttons, button] })
              setOpenButton(button.id)
            }}><Plus size={15} /> Додати кнопку</button></div>
          {!definition.buttons.length && <p className="muted">Кнопок ще немає.</p>}
          <div className="config-list">
            {definition.buttons.map(button => <section className="config-item" key={button.id}>
              <button className="config-toggle" type="button" aria-expanded={openButton === button.id}
                onClick={() => setOpenButton(openButton === button.id ? null : button.id)}>
                <strong>{button.name || 'Нова кнопка'}</strong><span>{button.action === 'create' ? 'Створення' : 'Оновлення'}</span>
                {openButton === button.id ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>
              {openButton === button.id && <div className="config-detail editor-stack">
                <ActionEditor button={button} entityId={entity.id} definition={definition} workspace={workspace}
                  change={updated => setDefinition({ ...definition, buttons: definition.buttons.map(item => item.id === button.id ? updated : item) })} />
                <button className="button ghost small danger push-right" type="button"
                  onClick={() => setDefinition({ ...definition, buttons: definition.buttons.filter(item => item.id !== button.id) })}><Trash2 size={15} /> Прибрати кнопку</button>
              </div>}
            </section>)}
          </div>
        </>}
      </div>
      <footer className="modal-footer"><button type="button" className="button outline" disabled={busy} onClick={close}>Скасувати</button>
        <button type="submit" className="button primary" disabled={busy}>{busy ? 'Збереження…' : 'Зберегти сутність'}</button></footer>
    </form>
  </Modal>
}
