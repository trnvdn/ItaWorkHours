import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, Ellipsis, ExternalLink, Plus, SearchX, Zap } from 'lucide-react'
import { EntityIcon } from './components'
import { displayValue, durationText, getValue } from './model'
import type { Entity, Entry, Field, SmartButton, Value, View, Workspace } from './model'
import type { ViewTimeZone } from './viewTimeZone'
import { findShortcut } from './shortcuts'

const colorClass = (field: Field, value: Value) => {
  if (value === 'Готово' || value === 'Низький') return 'pill green'
  if (value === 'У роботі' || value === 'Високий') return 'pill amber'
  return ['pill blue', 'pill purple', 'pill teal'][(field.options?.indexOf(String(value)) ?? 0) % 3] ?? 'pill'
}

function Cell({ field, entry, entity, workspace, edit, timeZone }: {
  field: Field; entry: Entry; entity: Entity; workspace: Workspace; edit: (entry: Entry) => void
  timeZone?: ViewTimeZone | null
}) {
  const value = getValue(field, entry.values)
  if (field.id === entity.definition.titleFieldId) return <button className="record-link" onClick={() => edit(entry)}>
    {String(value ?? 'Без назви')}</button>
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
      return <button key={String(id)} className="relation-pill" title={displayValue(field, id, workspace)}
        onClick={() => edit(record)}>{displayValue(field, id, workspace)}</button>
    })}</div>
  }
  return <span className={value == null ? 'muted' : undefined} title={text}>{text}</span>
}

export function WorkspaceTable({ entity, view, workspace, entries, allCount, create, edit, runButton, busy, selectedEntryId, selectEntry }: {
  entity: Entity; view: View; workspace: Workspace; entries: Entry[]; allCount: number
  create: () => void; edit: (entry: Entry) => void; runButton: (entry: Entry, button: SmartButton) => void; busy: boolean
  selectedEntryId?: string; selectEntry: (id: string | null) => void
}) {
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [menu, setMenu] = useState<{ id: string; x: number; top: number; bottom: number } | null>(null)
  const columns = view.columns.map(id => entity.definition.fields.find(field => field.id === id)).filter(field => field !== undefined)
  const groupField = entity.definition.fields.find(field => field.id === view.groupBy)
  const durationField = entity.definition.fields.find(field => field.type === 'duration')
  const groups = new Map<string, { label: string; rows: Entry[] }>()
  for (const entry of entries) {
    const value = groupField ? getValue(groupField, entry.values) : null
    const key = JSON.stringify(Array.isArray(value) ? [...value].sort() : value)
    const group = groups.get(key)
    if (group) group.rows.push(entry)
    else groups.set(key, { label: groupField ? displayValue(groupField, value, workspace, view.timeZone) : '', rows: [entry] })
  }
  const collapseEnabled = workspace.preferences.collapseGroups
  const firstVisibleEntry = [...groups].find(([key]) => !collapseEnabled || !collapsed.includes(key))?.[1].rows[0]?.id

  function renderRow(entry: Entry) {
    const actions = workspace.preferences.buttons ? entity.definition.buttons : []
    const selected = selectedEntryId === entry.id
    return <tr key={entry.id} data-record-row data-selected={selected || undefined} aria-current={selected || undefined}
      tabIndex={entry.id === (selectedEntryId ?? firstVisibleEntry) ? 0 : -1}
      onFocus={() => selectEntry(entry.id)}
      onClick={event => {
        selectEntry(entry.id)
        if (event.target instanceof Element && !event.target.closest('button, a')) event.currentTarget.focus()
      }}
      onKeyDown={event => {
        if (!workspace.preferences.shortcuts || event.target !== event.currentTarget) return
        const action = findShortcut(workspace.preferences.shortcutBindings, event.nativeEvent)
        if (action !== 'next' && action !== 'previous') return
        event.preventDefault()
        const rows = [...(event.currentTarget.closest('table')?.querySelectorAll<HTMLTableRowElement>('tr[data-record-row]') ?? [])]
        rows[rows.indexOf(event.currentTarget) + (action === 'next' ? 1 : -1)]?.focus()
      }}>
      {columns.map(field => <td key={field.id} data-type={field.type} data-label={field.name}
      data-title={field.id === entity.definition.titleFieldId || undefined}>
      <Cell field={field} entry={entry} entity={entity} workspace={workspace} edit={edit} timeZone={view.timeZone} />
    </td>)}
      <td className="row-tools">
        <button className="button icon ghost row-menu-trigger" title="Дії запису" aria-label="Дії запису"
          aria-expanded={menu?.id === entry.id} onClick={event => {
            const { right, top, bottom } = event.currentTarget.getBoundingClientRect()
            setMenu(menu?.id === entry.id ? null : { id: entry.id, x: right, top, bottom })
          }}><Ellipsis size={17} /></button>
        {menu?.id === entry.id && createPortal(<>
          <button className="menu-scrim" aria-label="Закрити меню" onClick={() => setMenu(null)} onWheel={() => setMenu(null)} />
          <div className="row-menu" onKeyDown={event => { if (event.key === 'Escape') setMenu(null) }}
            style={{ right: Math.max(8, innerWidth - menu.x), ...(innerHeight - menu.bottom < 225
              ? { bottom: innerHeight - menu.top + 2 } : { top: menu.bottom + 2 }) }}>
            <button onClick={() => { setMenu(null); edit(entry) }}>Редагувати</button>
            {actions.map(button => <button key={button.id} disabled={busy} onClick={() => { setMenu(null); runButton(entry, button) }}>
              <Zap size={14} /> {button.name}</button>)}
          </div>
        </>, document.body)}
      </td>
    </tr>
  }

  return <>
    <div className="table-scroll">
      <table>
        <thead><tr>{columns.map(field => <th key={field.id} scope="col">
          {field.name}{view.sortBy === field.id && (view.descending ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
        </th>)}<th scope="col" className="row-tools"><span className="sr-only">Дії</span></th></tr></thead>
        {[...groups].map(([key, group]) => {
          const closed = workspace.preferences.collapseGroups && collapsed.includes(key)
          const total = durationField ? group.rows.reduce((sum, entry) => sum + Number(getValue(durationField, entry.values) ?? 0), 0) : 0
          return <tbody key={key}>
            {groupField && <tr className="group-row"><th scope="rowgroup" colSpan={columns.length + 1}>
              <div className="group-label">
                {collapseEnabled && <button className="button icon ghost" aria-expanded={!closed}
                  aria-label={(closed ? 'Розгорнути ' : 'Згорнути ') + group.label} onClick={() => {
                    if (!closed && group.rows.some(row => row.id === selectedEntryId)) selectEntry(null)
                    setCollapsed(closed ? collapsed.filter(item => item !== key) : [...collapsed, key])
                  }}>
                  {closed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}</button>}
                <strong>{group.label}</strong><span className="count">{group.rows.length}</span>
                {durationField && workspace.preferences.totals && <span className="muted push-right">{durationText(total)}</span>}
              </div>
            </th></tr>}
            {!closed && group.rows.map(renderRow)}
          </tbody>
        })}
      </table>
    </div>
    {!entries.length && <div className="empty-state">
      <div className="empty-icon">{allCount ? <SearchX size={25} /> : <EntityIcon name={entity.definition.icon} size={26} />}</div>
      <h3>{allCount ? 'Збігів немає' : 'Записів поки немає'}</h3>
      <p>{allCount ? 'Змініть фільтри або пошуковий запит.' : 'Створіть перший запис у цій сутності.'}</p>
      {!allCount && <button className="button outline" onClick={create}><Plus size={16} /> Додати запис</button>}
    </div>}
  </>
}
