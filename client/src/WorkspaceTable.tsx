import { Fragment, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type { Ref } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, Copy, Ellipsis, ExternalLink, History, Pencil, Plus, SearchX, Send, Trash2, Zap } from 'lucide-react'
import { copyFieldFor, copyText } from './clipboard'
import { EntityIcon, ErrorNotice, ValueInput, ZoneTag } from './components'
import { RecordHistory } from './RecordHistory'
import { displayValue, durationText, entryTitle, entryValue, getValue, isBlank, lockHint, transferLocked, unavailableHint } from './model'
import { appearancePalette, defaultAppearance } from './appearance'
import { columnAttrs } from './columnStyle'
import type { Entity, Entry, Field, SmartButton, Value, Values, View, Workspace } from './model'
import { pluZone, shownZone } from './plu'
import type { ViewTimeZone } from './viewTimeZone'
import { convertViewTime } from './viewTimeZone'

const colorClass = (field: Field, value: Value) => {
  if (value === 'Готово' || value === 'Низький') return 'pill green'
  if (value === 'У роботі' || value === 'Високий') return 'pill amber'
  return ['pill blue', 'pill purple', 'pill teal'][(field.options?.indexOf(String(value)) ?? 0) % 3] ?? 'pill'
}

const defaultColumnWidth = (field: Field) => field.type === 'longText' ? 340
  : field.type === 'relation' || field.type === 'multiRelation' ? 220
  : field.type === 'dateTime' ? 156 : 112

function Cell({ field, entry, entity, workspace, edit, timeZone, copyCode }: {
  field: Field; entry: Entry; entity: Entity; workspace: Workspace; edit: (entry: Entry) => void
  timeZone?: ViewTimeZone | null; copyCode: (code: Value) => Promise<boolean>
}) {
  const value = entryValue(field, entry, workspace)
  if (field.id === entity.definition.titleFieldId) return <button className="record-link" onClick={event => {
    if (event.detail === 0) edit(entry)
  }} onDoubleClick={() => edit(entry)}>{String(value ?? 'Без назви')}</button>
  if (field.type === 'boolean') return <span role="img" className={value ? 'flag on' : 'flag'}
    aria-label={value ? 'Позначено' : 'Без позначки'}>{value && <Check size={12} />}</span>
  if (field.type === 'url' && typeof value === 'string') return <a className="external" href={value} target="_blank" rel="noreferrer" title={value}>
    Відкрити <ExternalLink size={13} /></a>
  const text = displayValue(field, value, workspace, timeZone)
  if (field.type === 'select' && value != null) return <span className={colorClass(field, value)}>{text}</span>
  if ((field.type === 'relation' || field.type === 'multiRelation') && value != null) {
    const ids = Array.isArray(value) ? value : [value]
    return <div className="relation-list">{ids.map(id => {
      const record = workspace.records.find(item => item.id === id)
      if (!record) return null
      const code = record.entityId === 'tasks' ? record.values.code : null
      return <span key={String(id)} className="relation-item"><button className="relation-pill" title={displayValue(field, id, workspace)}
        onClick={() => edit(record)}>{displayValue(field, id, workspace)}</button>
        {code != null && code !== '' && <CopyCodeButton code={code} copy={copyCode} />}</span>
    })}</div>
  }
  return <span className={value == null ? 'muted' : undefined} title={text}>{text}</span>
}

function CopyCodeButton({ code, copy }: { code: Value; copy: (code: Value) => Promise<boolean> }) {
  const [done, setDone] = useState(false)
  const timer = useRef<number>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return <button type="button" className="copy-code" title="Копіювати код задачі" aria-label={`Копіювати код задачі ${code}`}
    onMouseDown={event => event.preventDefault()}
    onClick={async event => {
      event.stopPropagation()
      if (!await copy(code)) return
      setDone(true)
      clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setDone(false), 1500)
    }}>{done ? <Check size={13} /> : <Copy size={13} />}</button>
}

function GroupPick({ label, ids, picked, pick }: { label: string; ids: string[]; picked: string[]; pick: (ids: string[], value: boolean) => void }) {
  const count = ids.filter(id => picked.includes(id)).length
  return <input type="checkbox" checked={count === ids.length} aria-label={'Обрати для перенесення всю групу: ' + label}
    ref={input => { if (input) input.indeterminate = count > 0 && count < ids.length }} onChange={event => pick(ids, event.target.checked)} />
}

export function WorkspaceTable({ entity, view, workspace, entries, allCount, create, edit, saveInline, saveWidth, runButton, busy, selectedEntryId, selectEntry, tableRef, copyRef, copyJournal, transfer, picked, pick }: {
  entity: Entity; view: View; workspace: Workspace; entries: Entry[]; allCount: number
  create: () => void; edit: (entry: Entry, confirmDelete?: boolean) => void; runButton: (entry: Entry, button: SmartButton) => void; busy: boolean
  saveInline: (values: Values, entry?: Entry, unlock?: boolean) => Promise<Entry>
  saveWidth: (fieldId: string, width: number) => void
  selectedEntryId: string | null; selectEntry: (id: string | null) => void
  tableRef: Ref<HTMLTableElement>; copyRef: Ref<(entry: Entry) => void>
  copyJournal: (entry: Entry) => Promise<void>; transfer?: (id: string) => void
  picked: string[] | null; pick: (ids: string[], value: boolean) => void
}) {
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [menu, setMenu] = useState<{ id: string; x: number; top: number; bottom: number } | null>(null)
  const [inline, setInline] = useState<{ entry?: Entry; values: Values; unlocked?: boolean } | null>(null)
  const [historyId, setHistoryId] = useState<string | null>(null)
  const historyEntry = workspace.records.find(entry => entry.id === historyId)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [clipboardStatus, setClipboardStatus] = useState('')
  const [widths, setWidths] = useState<Record<string, number>>(() =>
    workspace.preferences.columnWidths?.[entity.id + '/' + view.id] ?? {})
  const drag = useRef<{ x: number; width: number } | null>(null)
  const inlineForm = useRef<HTMLFormElement>(null)
  const zone = shownZone(workspace, entity, view)
  const journalZone = entity.id === 'journal' ? pluZone(workspace) : null
  const surface = appearancePalette(workspace.preferences.appearance ?? defaultAppearance)
  const columns = view.columns.map(id => entity.definition.fields.find(field => field.id === id)).filter(field => field !== undefined)
  const groupField = entity.definition.fields.find(field => field.id === view.groupBy)
  const durationField = entity.definition.fields.find(field => field.type === 'duration')
  const groups = new Map<string, { label: string; rows: Entry[] }>()
  for (const entry of entries) {
    const raw = groupField ? entryValue(groupField, entry, workspace) : null
    const value = groupField?.type === 'dateTime' && typeof raw === 'string'
      ? (view.timeZone ? convertViewTime(raw, view.timeZone) ?? raw : raw).slice(0, 10) : raw
    const key = JSON.stringify(Array.isArray(value) ? [...value].sort() : value)
    const group = groups.get(key)
    if (group) group.rows.push(entry)
    else groups.set(key, { label: groupField
      ? groupField.type === 'dateTime' && !value ? 'Без дати'
        : displayValue(groupField.type === 'dateTime' ? { ...groupField, type: 'date' } : groupField, value, workspace)
      : '', rows: [entry] })
  }
  const collapseEnabled = workspace.preferences.collapseGroups
  const selectedGroup = [...groups].find(([, group]) => group.rows.some(entry => entry.id === selectedEntryId))?.[0]
  const isClosed = (key: string) => collapseEnabled && collapsed.includes(key) && key !== selectedGroup
  const visibleEntries = [...groups].flatMap(([key, group]) => isClosed(key) ? [] : group.rows)
  const activeEntryId = visibleEntries.find(entry => entry.id === selectedEntryId)?.id ?? visibleEntries[0]?.id ?? null
  if (selectedGroup !== undefined && collapseEnabled && collapsed.includes(selectedGroup)) setCollapsed(collapsed.filter(item => item !== selectedGroup))
  useLayoutEffect(() => {
    if (activeEntryId !== selectedEntryId) selectEntry(activeEntryId)
  }, [activeEntryId, selectedEntryId, selectEntry])
  const inlineId = inline?.entry?.id ?? (inline ? 'new' : null)
  useLayoutEffect(() => {
    if (inlineId) inlineForm.current?.querySelector<HTMLElement>('input, textarea, select')?.focus()
  }, [inlineId])

  function resize(id: string, width: number, persist = false) {
    const next = Math.max(96, Math.min(2400, Math.round(width)))
    setWidths(current => ({ ...current, [id]: next }))
    if (persist) saveWidth(id, next)
  }

  function startInline(entry?: Entry) {
    setError('')
    setFieldErrors({})
    setInline({ entry, values: { ...entry?.values } })
  }

  async function copy(value: Value | undefined, label: string) {
    const ok = await copyText(value)
    setClipboardStatus(ok ? label : 'Не вдалося скопіювати')
    return ok
  }

  const copyTaskCode = (code: Value | undefined) => copy(code, 'Номер задачі скопійовано')
  const copyField = copyFieldFor(entity, 'row')

  function copyConfigured(entry: Entry) {
    if (!copyField) return
    const value = entryValue(copyField, entry, workspace)
    if (isBlank(value)) setClipboardStatus('Поле порожнє')
    else if (entity.id === 'journal' && copyField.id === 'text') void copyJournal(entry)
    else void copy(displayValue(copyField, value, workspace, view.timeZone), 'Скопійовано: ' + copyField.name)
  }
  useImperativeHandle(copyRef, () => copyConfigured)

  function renderInline() {
    if (!inline) return null
    const savedLock = !!inline.entry && transferLocked(entity, inline.entry.values)
    const locked = !!inline.entry && transferLocked(entity, inline.values)
    return <tr className="inline-edit-row"><td colSpan={columns.length + 1}>
      <form ref={inlineForm} className="inline-record-form" noValidate onSubmit={async event => {
        event.preventDefault()
        if (saving) return
        const entered = entity.definition.fields.filter(field => field.type !== 'duration' && field.type !== 'taskDuration')
        const blank = (field: Field) => { const value = inline.values[field.id]; return isBlank(typeof value === 'string' ? value.trim() : value) }
        const missing = Object.fromEntries(entered.filter(field => field.required && field.type !== 'boolean' && blank(field))
          .map(field => [field.id, `Заповніть поле «${field.name}».`]))
        const empty = entered.every(field => field.type === 'boolean' ? !inline.values[field.id] : blank(field))
        setFieldErrors(missing)
        if (empty) { setError('Не можна зберегти порожній запис. Заповніть хоча б одне поле.'); return }
        if (Object.keys(missing).length) { setError('Заповніть обов’язкові поля.'); return }
        if (!event.currentTarget.reportValidity()) return
        setSaving(true)
        setError('')
        try {
          const saved = await saveInline(inline.values, inline.entry, inline.unlocked)
          selectEntry(saved.id)
          setInline(null)
        } catch (issue) { setError((issue as Error).message) }
        finally { setSaving(false) }
      }}>
        <ErrorNotice error={error} />
        {locked && <p className="palette-warning" role="status">{lockHint}</p>}
        <fieldset className="inline-fields" disabled={saving}>
          {entity.definition.fields.filter(field => field.type !== 'duration' && field.type !== 'taskDuration').map(field =>
            <div key={field.id} className="field-label" data-type={field.type} data-invalid={fieldErrors[field.id] ? true : undefined}>
              {field.type !== 'boolean' && <span>{field.name}{field.required && ' *'}{field.type === 'dateTime' && journalZone && <> <ZoneTag id={journalZone.source} main={false} /></>}</span>}
              <fieldset className="locked-field" disabled={locked && field.id !== 'transferred'}>
                <ValueInput field={field} workspace={workspace} value={inline.values[field.id]} unavailable={unavailableHint(entity, field)}
                  onChange={value => {
                    setFieldErrors(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== field.id)))
                    setInline(current => current && ({ ...current, values: { ...current.values, [field.id]: value },
                      unlocked: current.unlocked || savedLock && field.id === 'transferred' && value === false }))
                  }} />
              </fieldset>
              {fieldErrors[field.id] && <span role="alert" className="field-error">{fieldErrors[field.id]}</span>}
            </div>)}
        </fieldset>
        <div className="inline-actions">
          <button type="button" className="button outline small" disabled={saving} onClick={() => setInline(null)}>Скасувати</button>
          <button type="submit" className="button primary small" disabled={saving}>{saving ? 'Збереження…' : 'Зберегти в рядку'}</button>
        </div>
      </form>
    </td></tr>
  }

  function renderRow(entry: Entry) {
    const actions = workspace.preferences.buttons ? entity.definition.buttons : []
    const selected = activeEntryId === entry.id
    const control = 'button, a, input, label'
    return <Fragment key={entry.id}><tr data-record-row data-selected={selected || undefined} aria-current={selected || undefined}
      tabIndex={selected ? 0 : -1}
      onFocus={() => selectEntry(entry.id)}
      onDoubleClick={event => {
        if (event.target instanceof Element && !event.target.closest(control + ', .row-menu')) edit(entry)
      }}
      onClick={event => {
        selectEntry(entry.id)
        if (event.target instanceof Element && !event.target.closest(control)) event.currentTarget.focus()
      }}>
      {columns.map((field, index) => <td key={field.id} data-type={field.type} data-label={field.name}
      data-title={field.id === entity.definition.titleFieldId || undefined} {...columnAttrs(view.columnStyles?.[field.id], 'cell', surface)}>
      {index === 0 && picked && <label className="row-pick"><input type="checkbox" checked={picked.includes(entry.id)}
        aria-label={'Обрати для перенесення: ' + entryTitle(entry, workspace)} onChange={event => pick([entry.id], event.target.checked)} /></label>}
      <Cell field={field} entry={entry} entity={entity} workspace={workspace} edit={edit} timeZone={view.timeZone} copyCode={copyTaskCode} />
    </td>)}
      <td className="row-tools">
        <button className="button icon ghost row-menu-trigger" type="button" aria-label="Редагувати в рядку" title="Редагувати в рядку"
          disabled={!!inline} onClick={() => startInline(entry)}><Pencil size={15} /></button>
        <button className="button icon ghost row-menu-trigger" title="Дії запису" aria-label="Дії запису"
          aria-expanded={menu?.id === entry.id} onClick={event => {
            const { right, top, bottom } = event.currentTarget.getBoundingClientRect()
            setMenu(menu?.id === entry.id ? null : { id: entry.id, x: right, top, bottom })
          }}><Ellipsis size={17} /></button>
        {menu?.id === entry.id && createPortal(<>
          <button className="menu-scrim" aria-label="Закрити меню" onClick={() => setMenu(null)} onWheel={() => setMenu(null)} />
          <div className="row-menu" onKeyDown={event => { if (event.key === 'Escape') setMenu(null) }}
            style={{ right: Math.max(8, innerWidth - menu.x), ...(innerHeight - menu.bottom < 260
              ? { bottom: innerHeight - menu.top + 2 } : { top: menu.bottom + 2 }) }}>
            <button onClick={() => { setMenu(null); edit(entry) }}>Редагувати</button>
            {entity.id === 'tasks' && entry.values.code != null && <button onClick={() => {
              setMenu(null); void copyTaskCode(entry.values.code)
            }}><Copy size={14} /> Копіювати номер задачі</button>}
            {entity.id === 'tasks' && entry.values.description && <button onClick={() => {
              setMenu(null); void copy(entry.values.description, 'Опис задачі скопійовано')
            }}><Copy size={14} /> Копіювати опис задачі</button>}
            {copyField && <button onClick={() => { setMenu(null); copyConfigured(entry) }}><Copy size={14} /> Копіювати: {copyField.name}</button>}
            <button onClick={() => { setMenu(null); setHistoryId(entry.id) }}><History size={14} /> Історія змін</button>
            {transfer && <button onClick={() => { setMenu(null); transfer(entry.id) }}><Send size={14} /> Перенести в ITA</button>}
            {actions.map(button => <button key={button.id} disabled={busy} onClick={() => { setMenu(null); runButton(entry, button) }}>
              <Zap size={14} /> {button.name}</button>)}
            <button className="danger" onClick={() => { setMenu(null); edit(entry, true) }}><Trash2 size={14} /> Видалити</button>
          </div>
        </>, document.body)}
      </td>
    </tr>{inline?.entry?.id === entry.id && renderInline()}</Fragment>
  }

  return <>
    <div className="table-scroll">
      <table ref={tableRef} style={{ minWidth: columns.reduce((sum, field) => sum + (widths[field.id] ?? defaultColumnWidth(field)), 84) }}>
        <colgroup>{columns.map(field => <col key={field.id} style={{ width: widths[field.id] ?? defaultColumnWidth(field) }} />)}<col style={{ width: 84 }} /></colgroup>
        <thead><tr>{columns.map(field => <th key={field.id} scope="col" {...columnAttrs(view.columnStyles?.[field.id], 'head', surface)}>
          {field.name}{field.type === 'dateTime' && zone && <> <ZoneTag {...zone} /></>}{view.sortBy === field.id && (view.descending ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
          <div className="column-resize" role="separator" aria-orientation="vertical" aria-label={'Ширина колонки ' + field.name}
            aria-valuemin={96} aria-valuenow={widths[field.id] ?? defaultColumnWidth(field)} tabIndex={0}
            onPointerDown={event => {
              if (event.button !== 0) return
              const header = event.currentTarget.parentElement!
              drag.current = { x: event.clientX, width: header.getBoundingClientRect().width }
              event.currentTarget.setPointerCapture(event.pointerId)
            }} onPointerMove={event => {
              if (drag.current) resize(field.id, drag.current.width + event.clientX - drag.current.x)
            }} onPointerUp={event => {
              if (drag.current && event.clientX !== drag.current.x)
                resize(field.id, drag.current.width + event.clientX - drag.current.x, true)
            }} onLostPointerCapture={() => { drag.current = null }}
            onKeyDown={event => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
              event.preventDefault()
              resize(field.id, event.currentTarget.parentElement!.getBoundingClientRect().width + (event.key === 'ArrowRight' ? 16 : -16), true)
            }} />
        </th>)}<th scope="col" className="row-tools"><span className="sr-only">Дії</span></th></tr></thead>
        {entity.id === 'journal' && <tbody>
          {inline && !inline.entry ? renderInline() : <tr className="inline-add-row"><td colSpan={columns.length + 1}>
            <button type="button" className="button ghost small" disabled={!!inline} onClick={() => startInline()}>
              <Plus size={16} /> Додати запис у таблиці
            </button>
          </td></tr>}
        </tbody>}
        {[...groups].map(([key, group]) => {
          const closed = isClosed(key)
          const total = durationField ? group.rows.reduce((sum, entry) => sum + Number(getValue(durationField, entry.values) ?? 0), 0) : 0
          return <tbody key={key}>
            {groupField && <tr className="group-row"><th scope="rowgroup" colSpan={columns.length + 1}>
              <div className="group-label">
                {picked && <GroupPick label={group.label} ids={group.rows.map(row => row.id)} picked={picked} pick={pick} />}
                {collapseEnabled && <button className="button icon ghost" aria-expanded={!closed}
                  aria-label={(closed ? 'Розгорнути ' : 'Згорнути ') + group.label} onClick={() => {
                    if (!closed && group.rows.some(row => row.id === selectedEntryId)) selectEntry(null)
                    setCollapsed(closed ? collapsed.filter(item => item !== key) : [...collapsed.filter(item => item !== key), key])
                  }}>
                  {closed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}</button>}
                <strong>{group.label}</strong><span className="count">{group.rows.length}</span>
                {durationField && workspace.preferences.totals && <span className="muted push-right">{durationText(total, workspace.preferences.durationFormat)}</span>}
              </div>
            </th></tr>}
            {!closed && group.rows.map(renderRow)}
          </tbody>
        })}
      </table>
    </div>
    {historyEntry && <RecordHistory entry={historyEntry} workspace={workspace} close={() => setHistoryId(null)} />}
    <span className="sr-only" role="status">{clipboardStatus}</span>
    {!entries.length && <div className="empty-state">
      <div className="empty-icon">{allCount ? <SearchX size={25} /> : <EntityIcon name={entity.definition.icon} size={26} />}</div>
      <h3>{allCount ? 'Збігів немає' : 'Записів поки немає'}</h3>
      <p>{allCount ? 'Змініть фільтри або пошуковий запит.' : 'Створіть перший запис у цій сутності.'}</p>
      {!allCount && entity.id !== 'journal' && <button className="button outline" onClick={create}><Plus size={16} /> Додати запис</button>}
    </div>}
  </>
}
