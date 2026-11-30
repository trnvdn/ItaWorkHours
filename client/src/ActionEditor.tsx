import { Plus, Trash2 } from 'lucide-react'
import { ValueInput } from './components'
import { sources } from './model'
import type { Assignment, Definition, Field, SmartButton, Source, Workspace } from './model'

function sourceOptions(field: Field, entityId: string): Source[] {
  const options: Source[] = ['fixed']
  if (field.type === 'dateTime') options.push('now')
  if (field.type === 'date') options.push('today')
  if (field.targetEntityId === entityId && (field.type === 'relation' || field.type === 'multiRelation')) options.push('current')
  return options
}

export function ActionEditor({ button, definition, entityId, workspace, change }: {
  button: SmartButton; definition: Definition; entityId: string; workspace: Workspace; change: (button: SmartButton) => void
}) {
  const targets = workspace.entities.map(entity => [entity.id, entity.id === entityId ? definition : entity.definition] as const)
  if (!targets.some(([id]) => id === entityId)) targets.push([entityId, definition])
  const target = (button.action === 'update' || button.targetEntityId === entityId) ? definition
    : targets.find(([id]) => id === button.targetEntityId)?.[1]
  const fields = target?.fields.filter(field => field.type !== 'duration' && field.type !== 'taskDuration') ?? []
  const available = fields.filter(field => !button.assignments.some(item => item.fieldId === field.id))
  const setAssignment = (index: number, value: Assignment) => change({
    ...button, assignments: button.assignments.map((item, position) => position === index ? value : item),
  })
  const fixed = (field: Field): Assignment => ({ fieldId: field.id, source: 'fixed', value: field.type === 'boolean' ? false : null })

  return <div className="editor-stack">
    <label>Назва кнопки<input required maxLength={120} value={button.name} onChange={event => change({ ...button, name: event.target.value })} /></label>
    <div className="form-row">
      <label>Дія<select value={button.action} onChange={event => change({
        ...button, action: event.target.value as SmartButton['action'], targetEntityId: entityId, assignments: [],
      })}><option value="create">Відкрити новий запис із заповненими полями</option><option value="update">Оновити поточний запис</option></select></label>
      {button.action === 'create' && <label>Цільова сутність<select required value={button.targetEntityId ?? ''} onChange={event => change({
        ...button, targetEntityId: event.target.value, assignments: [],
      })}><option value="">Виберіть…</option>{targets.map(([id, entity]) => <option key={id} value={id}>{entity.name}</option>)}</select></label>}
    </div>
    <section className="editor-section">
      <div className="section-heading"><h3>Значення полів</h3>
        <button type="button" className="button outline small" disabled={!available.length}
          onClick={() => change({ ...button, assignments: [...button.assignments, fixed(available[0])] })}><Plus size={15} /> Додати поле</button>
      </div>
      {button.assignments.map((assignment, index) => {
        const field = fields.find(item => item.id === assignment.fieldId)
        return <div className="rule-row" key={index}>
          <select aria-label="Поле призначення" value={assignment.fieldId} onChange={event => {
            const selected = fields.find(item => item.id === event.target.value)
            if (selected) setAssignment(index, fixed(selected))
          }}>
            {!field && <option value={assignment.fieldId}>Виберіть поле</option>}
            {[...available, ...(field ? [field] : [])].map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          {field && <>
            <select aria-label="Джерело значення" value={assignment.source}
              onChange={event => setAssignment(index, { ...fixed(field), source: event.target.value as Source })}>
              {sourceOptions(field, entityId).map(source => <option key={source} value={source}>{sources[source]}</option>)}
            </select>
            {assignment.source === 'fixed' && <ValueInput field={field} value={assignment.value} workspace={workspace}
              onChange={value => setAssignment(index, { ...assignment, value })} />}
          </>}
          <button type="button" className="button icon ghost danger" aria-label="Прибрати значення" onClick={() =>
            change({ ...button, assignments: button.assignments.filter((_, position) => position !== index) })}><Trash2 size={16} /></button>
        </div>
      })}
    </section>
  </div>
}
