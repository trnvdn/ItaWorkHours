import { useEffect, useState } from 'react'
import { ErrorNotice, Modal, ZoneTag } from './components'
import { displayValue, entryTitle, localNow, request } from './model'
import { pluZone } from './plu'
import { formatDateInput } from './timeInput'
import type { Entry, Field, Value, Workspace } from './model'

type Change = { fieldId: string; before?: Value; after?: Value }
type HistoryItem = { id: number; changedAt: string; source: keyof typeof changeSources; changes: Change[] }
const changeSources = { app: 'У застосунку', mcp: 'Через MCP', plu: 'Під час перенесення в ITA' } as const

export function RecordHistory({ entry, workspace, close }: { entry: Entry; workspace: Workspace; close: () => void }) {
  const [items, setItems] = useState<HistoryItem[] | null>(null)
  const [error, setError] = useState('')
  const fields = workspace.entities.find(entity => entity.id === entry.entityId)?.definition.fields ?? []
  const zone = entry.entityId === 'journal' ? pluZone(workspace) : null
  useEffect(() => {
    const controller = new AbortController()
    request<HistoryItem[]>('/entities/' + entry.entityId + '/records/' + entry.id + '/history', 'GET', undefined, controller.signal)
      .then(setItems, issue => { if (!controller.signal.aborted) setError((issue as Error).message) })
    return () => controller.abort()
  }, [entry.entityId, entry.id, entry.version])

  function shown(field: Field | undefined, value: Value | undefined) {
    if (!field) return String(value ?? '—')
    if (value != null && (field.type === 'relation' || field.type === 'multiRelation'))
      return [value].flat().map(id => workspace.records.some(row => row.id === id) ? displayValue(field, String(id), workspace) : 'Видалений запис').join(', ')
    return displayValue(field, value ?? (field.type === 'boolean' ? false : null), workspace)
  }

  return <Modal title="Історія змін" close={close} wide>
    <div className="modal-body editor-stack">
      <p className="muted">{entryTitle(entry, workspace)}</p>
      <ErrorNotice error={error} />
      {!items && !error && <p className="muted" role="status">Завантаження…</p>}
      {items && !items.length && <p className="muted">Цей запис ще не змінювали. Додавання запису сюди не входить.</p>}
      {items?.map(item => <section className="history-item" key={item.id}>
        <h3><time dateTime={item.changedAt}>{formatDateInput(localNow(new Date(item.changedAt)), workspace.preferences.use12HourClock)}</time>
          <span className={item.source === 'app' ? 'pill' : 'pill purple'}>{changeSources[item.source]}</span></h3>
        <dl>{item.changes.map(change => {
          const field = fields.find(row => row.id === change.fieldId)
          return <div key={change.fieldId}>
            <dt>{field?.name ?? 'Вилучене поле'}{field?.type === 'dateTime' && zone && <> <ZoneTag id={zone.source} main={false} /></>}</dt>
            <dd><del aria-label="Було">{shown(field, change.before)}</del> <span aria-hidden="true">→</span> <ins aria-label="Стало">{shown(field, change.after)}</ins></dd>
          </div>
        })}</dl>
      </section>)}
    </div>
    <footer className="modal-footer"><button className="button outline" type="button" onClick={close}>Закрити</button></footer>
  </Modal>
}
