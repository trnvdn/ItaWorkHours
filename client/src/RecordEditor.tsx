import { useEffect, useRef, useState } from 'react'
import { Copy, Search, Trash2 } from 'lucide-react'
import { ErrorNotice, Modal, ValueInput } from './components'
import { durationText, entryTitle, getValue, request } from './model'
import { applyDuration, parseDuration, wallTime } from './timeInput'
import type { DurationFormat, Entity, Entry, Field, Value, Values, Workspace } from './model'

export type Draft = { entity: Entity; entry?: Entry; values: Values; confirmDelete?: boolean }
type ItaTask = { code: string; title: string; description: string; url: string }

export function RecordEditor({ draft, workspace, close, save, remove, duplicate, createTask, title }: {
  draft: Draft; workspace: Workspace; close: () => void; save: (values: Values) => Promise<void>
  remove?: () => Promise<void>; duplicate?: (values: Values) => void
  createTask?: (entity: Entity, values: Values) => Promise<Entry>
  title?: string
}) {
  const [values, setValues] = useState(draft.values)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(draft.confirmDelete ?? false)
  const [error, setError] = useState('')
  const [lookingUp, setLookingUp] = useState(false)
  const [lookupNotice, setLookupNotice] = useState('')
  const [durationDraft, setDurationDraft] = useState<{ fieldId: string; text: string } | null>(null)
  const [lastBound, setLastBound] = useState<string | null>(null)
  const [related, setRelated] = useState<{ field: Field; draft: Draft } | null>(null)
  const activeLookup = useRef<AbortController | null>(null)
  useEffect(() => () => activeLookup.current?.abort(), [])

  const { fields, titleFieldId } = draft.entity.definition
  const codeField = draft.entity.id === 'tasks'
    ? fields.find(field => field.id === 'code' && (field.type === 'text' || field.type === 'number'))
    : undefined
  const activeDuration = fields.find(field => field.type === 'duration' && field.id === durationDraft?.fieldId)
  const durationFormat = workspace.preferences.durationFormat
  const tasks = createTask && workspace.entities.find(entity => entity.id === 'tasks')

  function openTask(field: Field, entity: Entity, query: string) {
    const initial: Values = {}
    const code = entity.definition.fields.find(item => item.id === 'code')
    const title = entity.definition.fields.find(item => item.id === entity.definition.titleFieldId)
    const number = /^(?:PLD\s*[-#]?\s*)?(\d+)$/i.exec(query)?.[1]
    if (number && code?.type === 'text') initial[code.id] = query
    else if (number && code?.type === 'number') initial[code.id] = Number(number)
    else if (query && title && (title.type === 'text' || title.type === 'longText')) initial[title.id] = query
    setRelated({ field, draft: { entity, values: initial } })
  }

  function changeValue(field: Field, value: Value) {
    if (field === codeField) { setLookupNotice(''); setError('') }
    if (field.type === 'dateTime' && wallTime(value) !== null) setLastBound(field.id)

    setValues(current => {
      const next = { ...current, [field.id]: value }
      const minutes = durationDraft ? parseDuration(durationDraft.text, durationFormat === 'decimal') : null
      if (minutes === null || !activeDuration || wallTime(value) === null ||
        (activeDuration.startFieldId !== field.id && activeDuration.endFieldId !== field.id)) return next
      return applyDuration(activeDuration, next, minutes, field.id)
    })
  }

  function changeDuration(field: Field, text: string) {
    setDurationDraft({ fieldId: field.id, text })
    const minutes = parseDuration(text, durationFormat === 'decimal')
    if (minutes === null) return
    setValues(current => applyDuration(field, current, minutes,
      lastBound && wallTime(current[lastBound]) !== null ? lastBound : null))
  }

  async function lookup() {
    const code = String(values.code ?? '').trim()
    if (!code || !codeField || activeLookup.current) return

    const controller = new AbortController()
    activeLookup.current = controller
    setLookingUp(true)
    setError('')
    setLookupNotice('')
    try {
      const task = await request<ItaTask>('/ita/tasks/lookup', 'POST', { code }, controller.signal)
      if (controller.signal.aborted) return
      setValues(current => {
        const updated: Values = { ...current, code: codeField.type === 'number' ? Number(task.code) : task.code }
        function fill(id: string, value: string, accepts: string[]) {
          if (value && fields.some(field => field.id === id && accepts.includes(field.type)) &&
            (updated[id] == null || String(updated[id]).trim() === '')) {
            updated[id] = value
          }
        }
        fill(titleFieldId, task.title, ['text', 'longText'])
        if (titleFieldId !== 'description') fill('description', task.description, ['text', 'longText'])
        fill('url', task.url, ['url', 'text'])
        return updated
      })
      setLookupNotice('Задачу знайдено в ITA.')
    } catch (issue) {
      if (!controller.signal.aborted) setError((issue as Error).message)
    } finally {
      if (activeLookup.current === controller) {
        activeLookup.current = null
        if (!controller.signal.aborted) setLookingUp(false)
      }
    }
  }

  async function run(action: () => Promise<void>) {
    if (lookingUp) return
    setBusy(true)
    setError('')
    try { await action() }
    catch (issue) { setError((issue as Error).message); setBusy(false) }
  }

  return <><Modal title={title ?? (draft.entry ? 'Редагування запису' : 'Створення запису')} close={() => { if (!busy) close() }}>
    <form onSubmit={event => { event.preventDefault(); if (!confirmDelete) void run(() => save(values)) }}>
      <div className="modal-body editor-stack">
        <div className="muted">{draft.entity.definition.name}</div>
        <ErrorNotice error={error} />
        {lookupNotice && <p className="muted" role="status">{lookupNotice}</p>}
        {confirmDelete && draft.entry && <section className="delete-confirm" aria-label="Підтвердження видалення">
          <p>Видалити запис «{entryTitle(draft.entry, workspace)}» назавжди?</p>
          <div><button className="button outline small" type="button" disabled={busy} onClick={() => {
            if (draft.confirmDelete) close()
            else setConfirmDelete(false)
          }}>Залишити запис</button>
            {remove && <button className="button destructive small" type="button" disabled={busy} onClick={() => void run(remove)}>Так, видалити</button>}</div>
        </section>}
        {!confirmDelete && <fieldset className="record-fields editor-stack" disabled={lookingUp || busy}>
          {fields.filter(field => field.type !== 'taskDuration').map(field => <div className="field-label" key={field.id}>
            {field.type !== 'boolean' && <span>{field.name}{field.required && <span className="required"> *</span>}</span>}
            {field.type === 'duration' ? <DurationInput field={field} values={values} format={durationFormat}
              text={durationDraft?.fieldId === field.id ? durationDraft.text : undefined}
              clearDraft={() => setDurationDraft(null)} change={text => changeDuration(field, text)} /> :
              <ValueInput field={field} value={values[field.id]} workspace={workspace} showNow={workspace.preferences.buttons}
              createRelated={tasks && field.type === 'relation' && field.targetEntityId === tasks.id
                ? query => openTask(field, tasks, query) : undefined}
              action={field === codeField && <button className="button outline" type="button"
                disabled={!String(values.code ?? '').trim() || busy} onClick={() => void lookup()}>
                <Search size={15} /> {lookingUp ? 'Пошук…' : 'Знайти в ITA'}
              </button>}
              onChange={value => changeValue(field, value)} />}
          </div>)}
        </fieldset>}
      </div>
      <footer className="modal-footer record-footer">
        {draft.entry && !confirmDelete && <div className="footer-tools">
          {workspace.preferences.duplicate && duplicate && <button className="button soft icon" type="button" aria-label="Дублювати" disabled={busy || lookingUp}
            onClick={() => duplicate(values)}><Copy size={16} /></button>}
          <button className="button ghost icon danger" type="button" aria-label="Видалити запис" disabled={busy || lookingUp}
            onClick={() => setConfirmDelete(true)}><Trash2 size={17} /></button>
        </div>}
        <button className="button outline" type="button" disabled={busy} onClick={close}>Скасувати</button>
        {!confirmDelete && <button type="submit" className="button primary" disabled={busy || lookingUp}>{busy ? 'Збереження…' : 'Зберегти запис'}</button>}
      </footer>
    </form>
  </Modal>
  {related && createTask && <RecordEditor draft={related.draft} workspace={workspace} title="Створення задачі"
    close={() => setRelated(null)} save={async taskValues => {
      const task = await createTask(related.draft.entity, taskValues)
      changeValue(related.field, task.id)
      setRelated(null)
    }} />}
  </>
}

function DurationInput({ field, values, text, change, clearDraft, format }: {
  field: Field; values: Values; text?: string; change: (text: string) => void; clearDraft: () => void; format?: DurationFormat
}) {
  const derived = getValue(field, values)
  const explicit = text?.trim() ? parseDuration(text, format === 'decimal') : null
  const hasBound = wallTime(values[field.startFieldId ?? '']) !== null || wallTime(values[field.endFieldId ?? '']) !== null
  const error = text?.trim() && explicit === null ? 'Введіть тривалість як 1.5, 1:30 або 90 хв.'
    : explicit !== null && !hasBound ? 'Вкажіть початок або кінець інтервалу.'
    : explicit !== null && derived !== explicit ? 'Перевірте межі інтервалу й тривалість.' : ''
  return <input aria-label={field.name} type="text" placeholder={format === 'decimal' ? '1.5 або 1:30' : '1:30 або 90 хв'}
    autoComplete="off" spellCheck={false}
    value={text ?? (typeof derived === 'number' ? durationText(derived, format) : '')}
    ref={input => { input?.setCustomValidity(error) }}
    onFocus={event => event.target.select()}
    onBlur={() => { if (text !== undefined && !text.trim()) clearDraft() }}
    onChange={event => change(event.target.value)} />
}
