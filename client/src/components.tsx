import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { BookOpen, CalendarDays, ClipboardList, Folder, Tag, Users, X } from 'lucide-react'
import { entryTitle } from './model'
import { DateInput } from './DateInput'
import { defaultRules } from './dateBlocks'
import { RelationSelect } from './RelationSelect'
import type { Field, Value, Workspace } from './model'

const icons = { journal: BookOpen, tasks: ClipboardList, folder: Folder, people: Users, tag: Tag, calendar: CalendarDays }

export function EntityIcon({ name, size = 18 }: { name: string; size?: number }) {
  const Icon = icons[name as keyof typeof icons] ?? Folder
  return <Icon size={size} aria-hidden="true" />
}

export function Modal({ title, close, children, wide }: { title: string; close: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  const backdropPressed = useRef(false)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    dialog?.querySelector<HTMLElement>('input:not([type=checkbox]), textarea, select')?.focus()
  }, [])
  return <dialog ref={ref} className={wide ? 'modal modal-wide' : 'modal'} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); close() }}
    onPointerDown={event => { backdropPressed.current = event.target === event.currentTarget }}
    onClick={event => { if (backdropPressed.current && event.target === event.currentTarget) close() }}>
    <div className="modal-inner">
      <header className="modal-header"><h2 id={titleId}>{title}</h2>
        <button className="button icon ghost" onClick={close} aria-label="Закрити"><X size={19} /></button></header>
      {children}
    </div>
  </dialog>
}

export function ValueInput({ field, value, onChange, workspace, showNow = false, action, createRelated }: {
  field: Field; value?: Value; onChange: (value: Value) => void; workspace: Workspace; showNow?: boolean
  action?: ReactNode
  createRelated?: (query: string) => void
}) {
  if (field.type === 'boolean') return <label className="checkbox-label check-value">
    <input type="checkbox" checked={value === true} onChange={event => onChange(event.target.checked)} />
    <span>{field.name}</span>
  </label>
  const isRelation = field.type === 'relation' || field.type === 'multiRelation'
  const options = isRelation
    ? workspace.records.filter(entry => entry.entityId === field.targetEntityId).map(entry => ({
        id: entry.id,
        name: [entry.values.code, entryTitle(entry, workspace)].filter(Boolean).join(' · '),
      }))
    : (field.options ?? []).map(option => ({ id: option, name: option }))
  const text = value == null || Array.isArray(value) ? '' : String(value)
  if (field.type === 'longText') return <textarea aria-label={field.name} rows={3} value={text} required={field.required}
    onChange={event => onChange(event.target.value)} />
  if (field.type === 'multiRelation') return <select multiple className="multi-select" aria-label={field.name} required={field.required}
    value={Array.isArray(value) ? value : []} onChange={event => onChange(Array.from(event.target.selectedOptions, option => option.value))}>
    {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
  </select>
  if (field.type === 'relation') return <RelationSelect label={field.name} options={options} value={text}
    required={field.required} change={onChange} create={createRelated} />
  if (field.type === 'select') return <select aria-label={field.name} value={text} required={field.required}
    onChange={event => onChange(event.target.value || null)}>
    <option value="">{options.length ? 'Виберіть…' : 'Немає доступних записів'}</option>
    {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
  </select>

  if (field.type === 'date' || field.type === 'dateTime') return <DateInput label={field.name} value={text}
    withTime={field.type === 'dateTime'} use12HourClock={workspace.preferences.use12HourClock}
    required={field.required} showNow={showNow} change={onChange} rules={{
      dateInputCheck: workspace.preferences.dateInputCheck ?? defaultRules.dateInputCheck,
      dateInputCorrection: workspace.preferences.dateInputCorrection ?? defaultRules.dateInputCorrection,
      dateInputAutoAdvance: workspace.preferences.dateInputAutoAdvance ?? defaultRules.dateInputAutoAdvance,
    }} />

  return <div className="input-with-button">
    <input aria-label={field.name} type={field.type}
      step={field.type === 'number' ? 'any' : undefined} value={text} required={field.required}
      onChange={event => {
        const input = event.target.value
        onChange(input === '' ? null : field.type === 'number' ? event.target.valueAsNumber : input)
      }} />
    {action}
  </div>
}

export function ErrorNotice({ error }: { error: string }) {
  return error && <div role="alert" className="error-notice">{error}</div>
}
