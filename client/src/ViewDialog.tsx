import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { ErrorNotice, Modal } from './components'
import { ViewEditor } from './ViewEditor'
import { expressionIssue } from './stats'
import type { Entity, View, Workspace } from './model'

export function ViewDialog({ entity, initial, workspace, existing, close, save }: {
  entity: Entity; initial: View; workspace: Workspace; existing: boolean; close: () => void
  save: (view: View, remove?: boolean) => Promise<void>
}) {
  const [view, setView] = useState(initial)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)

  async function submit(remove = false) {
    const issue = remove ? null : expressionIssue(view.stats ?? [])
    if (issue) { setError(issue); return }
    setError('')
    setBusy(true)
    try { await save(view, remove) }
    catch (issue) { setError((issue as Error).message); setBusy(false) }
  }

  return <Modal title={existing ? 'Налаштування подання' : 'Нове подання'} close={() => { if (!busy) close() }} wide>
    <form onSubmit={event => { event.preventDefault(); void submit() }}>
      <div className="modal-body editor-stack">
        <ErrorNotice error={error} />
        <ViewEditor view={view} entityId={entity.id} change={setView} fields={entity.definition.fields} workspace={workspace} />
        {confirm && <section className="delete-confirm">
          <p>Видалити подання «{view.name}»?</p>
          <div><button type="button" className="button outline small" disabled={busy} onClick={() => setConfirm(false)}>Залишити подання</button>
            <button type="button" className="button destructive small" disabled={busy} onClick={() => void submit(true)}>Так, видалити</button></div>
        </section>}
      </div>
      <footer className="modal-footer">
        {existing && entity.definition.views.length > 1 && <button className="button ghost danger footer-tools" type="button"
          disabled={busy} onClick={() => setConfirm(true)}><Trash2 size={16} /> Видалити подання</button>}
        <button className="button outline" type="button" disabled={busy} onClick={close}>Скасувати</button>
        <button type="submit" className="button primary" disabled={busy}>{busy ? 'Збереження…' : 'Зберегти подання'}</button>
      </footer>
    </form>
  </Modal>
}
