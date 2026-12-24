import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { PointerEvent, ReactNode } from 'react'
import { BookOpen, CalendarDays, ClipboardList, Folder, Tag, Users, X } from 'lucide-react'
import { entryTitle } from './model'
import { DateInput } from './DateInput'
import { defaultRules } from './dateBlocks'
import { RelationSelect } from './RelationSelect'
import { formatDateInput } from './timeInput'
import { zoneName } from './viewTimeZone'
import type { ViewTimeZone } from './viewTimeZone'
import type { OwnTime } from './plu'
import type { Field, Value, Workspace } from './model'

const icons = { journal: BookOpen, tasks: ClipboardList, folder: Folder, people: Users, tag: Tag, calendar: CalendarDays }

/** Чий це час: головний, у який переводимо, чи місцевий. */
export function ZoneTag({ id, main }: { id: string; main: boolean }) {
  return <span className={main ? 'zone-tag main' : 'zone-tag'} title={(main ? 'Головний час, як у PLU: ' : 'Місцевий час, як у журналі: ') + id}>{zoneName(id)}</span>
}

export function PluTime({ date, from, to, own, zone }: OwnTime & { own?: OwnTime | null; zone: ViewTimeZone | null }) {
  const span = (item: OwnTime) => (item.from || '—') + '–' + (item.to || '—')
  return <span className="plu-hours">{date && <span>{formatDateInput(date)}</span>}
    <span>{span({ date, from, to })} {zone && <ZoneTag id={zone.target} main />}</span>
    {zone && own && <span className="plu-own">{date && own.date !== date && formatDateInput(own.date).slice(0, 5) + ' '}{span(own)} <ZoneTag id={zone.source} main={false} /></span>}
  </span>
}

export function ZoneLegend({ zone }: { zone: ViewTimeZone | null }) {
  return zone && <p className="zone-legend"><ZoneTag id={zone.target} main /> головний час, саме він у PLU. <ZoneTag id={zone.source} main={false} /> місцевий час, як у журналі.</p>
}

export function EntityIcon({ name, size = 18 }: { name: string; size?: number }) {
  const Icon = icons[name as keyof typeof icons] ?? Folder
  return <Icon size={size} aria-hidden="true" />
}

const moveStep = 16
const moveHint = 'Перетягніть, щоб перемістити; Alt+стрілки — зсув на 16 px; подвійний клік — повернути на місце'

export function Modal({ title, close, children, wide }: { title: string; close: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  const backdropPressed = useRef(false)
  const drag = useRef<{ id: number; x: number; y: number; ox: number; oy: number } | null>(null)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    const field = dialog?.querySelector<HTMLElement>('input:not([type=checkbox]), textarea, select')
    // The focusable title bar must not take the first focus: keep it on the field or on the close button as before.
    const initial = field ?? dialog?.querySelector<HTMLElement>('.modal-header button')
    initial?.focus()
  }, [])
  // Keeps the dialog reachable: at least 160px of it horizontally and all of it vertically (it never exceeds the viewport height) inside the viewport.
  const clamp = useCallback((x: number, y: number, from: { x: number; y: number }) => {
    const dialog = ref.current
    if (!dialog) return { x, y }
    const rect = dialog.getBoundingClientRect()
    const baseLeft = rect.left - from.x, baseTop = rect.top - from.y
    const keep = Math.min(160, rect.width)
    return {
      x: Math.min(Math.max(x, keep - rect.width - baseLeft), window.innerWidth - keep - baseLeft),
      y: Math.max(-baseTop, Math.min(y, window.innerHeight - rect.height - baseTop)),
    }
  }, [])
  useEffect(() => {
    const onResize = () => setOffset(o => { const n = clamp(o.x, o.y, o); return n.x === o.x && n.y === o.y ? o : n })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [clamp])
  const stopDrag = (event: PointerEvent<HTMLElement>) => { if (drag.current?.id === event.pointerId) { drag.current = null; setDragging(false) } }
  const interactive = (target: EventTarget) => target instanceof Element && target.closest('button, input, select, textarea, a')
  return <dialog ref={ref} className={wide ? 'modal modal-wide' : 'modal'} aria-labelledby={titleId}
    data-moved={offset.x !== 0 || offset.y !== 0 || dragging ? '' : undefined}
    style={{ translate: `${offset.x}px ${offset.y}px` }}
    onCancel={event => { event.preventDefault(); close() }}
    onPointerDown={event => { backdropPressed.current = event.target === event.currentTarget }}
    onClick={event => { if (backdropPressed.current && event.target === event.currentTarget) close() }}>
    <div className="modal-inner">
      <header className={dragging ? 'modal-header dragging' : 'modal-header'} tabIndex={0} title={moveHint}
        onPointerDown={event => {
          if (event.button !== 0 || interactive(event.target)) return
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, ox: offset.x, oy: offset.y }
          setDragging(true)
        }}
        onPointerMove={event => {
          const d = drag.current
          if (d?.id === event.pointerId) setOffset(clamp(d.ox + event.clientX - d.x, d.oy + event.clientY - d.y, offset))
        }}
        onPointerUp={stopDrag}
        onPointerCancel={stopDrag}
        onDoubleClick={event => { if (!interactive(event.target)) setOffset({ x: 0, y: 0 }) }}
        onKeyDown={event => {
          if (event.target !== event.currentTarget || !event.altKey) return
          const dx = event.key === 'ArrowLeft' ? -moveStep : event.key === 'ArrowRight' ? moveStep : 0
          const dy = event.key === 'ArrowUp' ? -moveStep : event.key === 'ArrowDown' ? moveStep : 0
          if (!dx && !dy) return
          event.preventDefault()
          setOffset(clamp(offset.x + dx, offset.y + dy, offset))
        }}>
        <h2 id={titleId}>{title}</h2>
        <button className="button icon ghost" onClick={close} aria-label="Закрити"><X size={19} /></button></header>
      {children}
    </div>
  </dialog>
}

export function ValueInput({ field, value, onChange, workspace, showNow = false, action, createRelated, unavailable }: {
  field: Field; value?: Value; onChange: (value: Value) => void; workspace: Workspace; showNow?: boolean; unavailable?: string
  action?: ReactNode
  createRelated?: (query: string) => void
}) {
  if (field.type === 'boolean') return <label className="checkbox-label check-value" title={unavailable}>
    <input type="checkbox" checked={value === true} disabled={!!unavailable} aria-description={unavailable} onChange={event => onChange(event.target.checked)} />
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
