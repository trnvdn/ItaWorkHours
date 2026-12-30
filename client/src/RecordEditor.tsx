import { useEffect, useRef, useState } from 'react'
import { Check, Copy, FileText, History, Search, Send, Trash2 } from 'lucide-react'
import { copyFieldFor, copyText } from './clipboard'
import { ErrorNotice, Modal, ValueInput, ZoneTag } from './components'
import { itaPrefix, pluPrefix, pluTime, pluZone } from './plu'
import type { ItaTask, JournalText } from './plu'
import { PluTaskPicker } from './PluTaskPicker'
import { RecordHistory } from './RecordHistory'
import { RelationSelect } from './RelationSelect'
import { displayValue, durationText, entryTitle, getValue, isBlank, lockHint, request, transferLocked, unavailableHint } from './model'
import { applyDuration, formatDateInput, parseDuration, wallTime } from './timeInput'
import type { DeleteOption, DeleteReferences, DurationFormat, Entity, Entry, Field, Value, Values, Workspace } from './model'

export type Draft = { entity: Entity; entry?: Entry; values: Values; confirmDelete?: boolean }

export function RecordEditor({ draft, workspace, close, save, remove, duplicate, createTask, journalText, transfer, title }: {
  draft: Draft; workspace: Workspace; close: () => void; save: (values: Values, unlock: boolean) => Promise<void>
  remove?: (option?: DeleteOption) => Promise<void>; duplicate?: (values: Values) => void
  createTask?: (entity: Entity, values: Values) => Promise<Entry>
  journalText?: JournalText
  transfer?: (id: string) => void
  title?: string
}) {
  const [values, setValues] = useState(draft.values)
  const zone = draft.entity.id === 'journal' ? pluZone(workspace) : null
  const [busy, setBusy] = useState(false)
  const savedLock = !!draft.entry && transferLocked(draft.entity, draft.entry.values)
  const locked = !!draft.entry && transferLocked(draft.entity, values)
  const [unlocked, setUnlocked] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(!savedLock && !!draft.confirmDelete)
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
  const [copyStatus, setCopyStatus] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const cardCopyField = copyFieldFor(draft.entity, 'card')

  function copyTargetsFor(field: Field) {
    const task = field.type === 'relation' && field.targetEntityId === 'tasks'
      ? workspace.records.find(record => record.id === values[field.id])?.values
      : draft.entity.id === 'tasks' && (field.id === 'code' || field.id === 'description') ? { [field.id]: values[field.id] } : undefined
    const targets: { title: string; status: string; value: Value | undefined; icon?: typeof Copy; prepare?: () => ReturnType<JournalText> }[] = [
      { title: 'Копіювати номер задачі', status: 'Номер задачі скопійовано', value: task?.code },
      { title: 'Копіювати опис задачі', status: 'Опис задачі скопійовано', value: task?.description, icon: FileText },
    ].filter(target => target.value != null && String(target.value).trim() !== '')
    const own = draft.entity.id === 'tasks' && (field.id === 'code' || field.id === 'description')
    if (field.id === cardCopyField?.id && !(own && targets.length) && !isBlank(values[field.id]))
      targets.push({ title: 'Копіювати: ' + field.name, status: 'Скопійовано: ' + field.name,
        value: displayValue(field, values[field.id], workspace),
        prepare: journalText && draft.entity.id === 'journal' && field.id === 'text' ? () => journalText(values.text, values.task) : undefined })
    return targets
  }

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
    if (savedLock && field.id === 'transferred' && value === false) setUnlocked(true)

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

  async function lookup(picked?: string) {
    const code = picked ?? String(values.code ?? '').trim()
    if (!code || !codeField || activeLookup.current) return

    const controller = new AbortController()
    activeLookup.current = controller
    setLookingUp(true)
    setError('')
    setLookupNotice('')
    try {
      const task = await request<ItaTask>('/ita/tasks/lookup', 'POST', { code }, controller.signal)
      if (controller.signal.aborted) return
      const prefix = itaPrefix(task)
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
        fill('pluPrefix', prefix, ['text', 'longText'])
        return updated
      })
      const kept = isBlank(values.pluPrefix) ? prefix : pluPrefix(values.pluPrefix)
      setLookupNotice('Задачу знайдено в ITA.' + (!fields.some(field => field.id === 'pluPrefix') ? ''
        : kept !== prefix ? ' Префікс для PLU не змінено, хоча в ITA ' + (prefix ? 'він інший: ' + prefix : 'його немає.')
          : prefix ? ' Префікс для PLU заповнено.'
            : task.workLogName ? ' Префікс для PLU не потрібен.' : ' «Найменування для журналу» в ITA порожнє, тому префікс для PLU не визначено.'))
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
    <form onSubmit={event => { event.preventDefault(); if (!confirmDelete) void run(() => save(values, unlocked)) }}>
      <div className="modal-body editor-stack">
        <div className="record-heading"><span className="muted">{draft.entity.definition.name}</span>
          {draft.entry && <button className="button ghost small" type="button" onClick={() => setHistoryOpen(true)}><History size={14} /> Історія змін</button>}</div>
        <ErrorNotice error={error} />
        {lookupNotice && <p className="muted" role="status">{lookupNotice}</p>}
        {locked && <p className="palette-warning" role="status">{lockHint}</p>}
        {confirmDelete && draft.entry && <DeleteConfirm entry={draft.entry} workspace={workspace} busy={busy} remove={remove}
          fail={setError} run={run} cancel={() => {
            if (draft.confirmDelete) close()
            else setConfirmDelete(false)
          }} />}
        {!confirmDelete && <fieldset className="record-fields editor-stack" disabled={lookingUp || busy}>
          {fields.filter(field => field.type !== 'taskDuration').map(field => {
            const copyTargets = copyTargetsFor(field)
            const control = field.type === 'duration' ? <DurationInput field={field} values={values} format={durationFormat}
              text={durationDraft?.fieldId === field.id ? durationDraft.text : undefined}
              clearDraft={() => setDurationDraft(null)} change={text => changeDuration(field, text)} /> :
              <ValueInput field={field} value={values[field.id]} workspace={workspace} showNow={workspace.preferences.buttons}
              unavailable={unavailableHint(draft.entity, field)}
              createRelated={tasks && field.type === 'relation' && field.targetEntityId === tasks.id
                ? query => openTask(field, tasks, query) : undefined}
              action={field === codeField && <button className="button outline" type="button"
                disabled={!String(values.code ?? '').trim() || busy} onClick={() => void lookup()}>
                <Search size={15} /> {lookingUp ? 'Пошук…' : 'Знайти в ITA'}
              </button>}
              onChange={value => changeValue(field, value)} />
            const input = locked && field.id !== 'transferred' ? <fieldset className="locked-field" disabled>{control}</fieldset> : control
            return <div className="field-label" key={field.id}>
              {field.type !== 'boolean' && <span>{field.name}{field.required && <span className="required"> *</span>}
                {field.type === 'dateTime' && zone && <> <ZoneTag id={zone.source} main={false} /></>}</span>}
              {copyTargets.length ? <div className="field-copy">{input}
                {copyTargets.map(target => <CopyFieldButton key={target.title} {...target} announce={setCopyStatus} warn={setError} />)}</div> : input}
              {field.type === 'dateTime' && zone && pluTime(values[field.id], zone) && <span className="zone-legend">{formatDateInput(pluTime(values[field.id], zone), workspace.preferences.use12HourClock)} <ZoneTag id={zone.target} main /></span>}
              {field === codeField && <PluTaskPicker pick={code => {
                changeValue(field, field.type === 'number' ? Number(code) : code)
                void lookup(code)
              }} />}
            </div>
          })}
        </fieldset>}
        <span className="sr-only" role="status">{copyStatus}</span>
      </div>
      <footer className="modal-footer record-footer">
        {draft.entry && !confirmDelete && <div className="footer-tools">
          {workspace.preferences.duplicate && duplicate && <button className="button soft icon" type="button" aria-label="Дублювати" disabled={busy || lookingUp}
            onClick={() => duplicate(values)}><Copy size={16} /></button>}
          {transfer && <button className="button soft" type="button" disabled={busy || lookingUp || values !== draft.values}
            title={values !== draft.values ? 'Спершу збережіть зміни' : undefined} onClick={() => transfer(draft.entry!.id)}><Send size={15} /> Перенести в ITA</button>}
          <button className="button ghost icon danger" type="button" aria-label="Видалити запис" disabled={busy || lookingUp || savedLock}
            title={savedLock ? 'Спершу зніміть «Передано в ITA» і збережіть запис' : undefined}
            onClick={() => setConfirmDelete(true)}><Trash2 size={17} /></button>
        </div>}
        <button className="button outline" type="button" disabled={busy} onClick={close}>Скасувати</button>
        {!confirmDelete && <button type="submit" className="button primary" disabled={busy || lookingUp}>{busy ? 'Збереження…' : 'Зберегти запис'}</button>}
      </footer>
    </form>
  </Modal>
  {historyOpen && draft.entry && <RecordHistory entry={draft.entry} workspace={workspace} close={() => setHistoryOpen(false)} />}
  {related && createTask && <RecordEditor draft={related.draft} workspace={workspace} title="Створення задачі"
    close={() => setRelated(null)} save={async taskValues => {
      const task = await createTask(related.draft.entity, taskValues)
      changeValue(related.field, task.id)
      setRelated(null)
    }} />}
  </>
}

function DeleteConfirm({ entry, workspace, busy, remove, run, fail, cancel }: {
  entry: Entry; workspace: Workspace; busy: boolean; remove?: (option?: DeleteOption) => Promise<void>
  run: (action: () => Promise<void>) => Promise<void>; fail: (message: string) => void; cancel: () => void
}) {
  const [references, setReferences] = useState<DeleteReferences | null>(null)
  const [mode, setMode] = useState<DeleteOption['mode'] | ''>('')
  const [replacementId, setReplacementId] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    request<DeleteReferences>('/entities/' + entry.entityId + '/records/' + entry.id + '/references', 'GET', undefined, controller.signal)
      .then(setReferences, issue => { if (!controller.signal.aborted) fail((issue as Error).message) })
    return () => controller.abort()
  }, [entry.entityId, entry.id, fail])

  const sum = (groups: DeleteReferences['direct']) => groups.reduce((total, group) => total + group.count, 0)
  const list = (groups: DeleteReferences['direct']) => groups.map(group => group.name).join(', ')
  const linked = references ? sum(references.direct) : 0
  const cascade = references ? sum(references.cascade) : 0
  const tooMany = references !== null && cascade > references.limit
  const options = workspace.records.filter(item => item.entityId === entry.entityId && item.id !== entry.id).map(item => ({
    id: item.id, name: [item.values.code, entryTitle(item, workspace)].filter(Boolean).join(' · '),
  }))
  const choice: DeleteOption | undefined = mode === 'cascade' ? { mode, expected: cascade }
    : mode === 'replace' && replacementId ? { mode, replacementId, expected: linked } : undefined
  const ready = references !== null && (linked === 0 || choice !== undefined)
  const confirm = linked === 0 ? 'Так, видалити' : mode === 'cascade' ? 'Видалити запис разом із пов’язаними'
    : mode === 'replace' ? 'Замінити зв’язки й видалити запис' : 'Виберіть дію'

  return <section className="delete-confirm" aria-label="Підтвердження видалення">
    <p>Видалити запис «{entryTitle(entry, workspace)}» назавжди?</p>
    {references === null && <p className="muted" role="status">Перевірка пов’язаних записів…</p>}
    {linked > 0 && <>
      <p role="status">Пов’язаних записів: {linked} ({list(references!.direct)})</p>
      <label className="checkbox-label"><input type="radio" name="delete-mode" disabled={busy || tooMany} checked={mode === 'cascade'}
        onChange={() => setMode('cascade')} />
        <span>Видалити разом із пов’язаними записами{cascade > linked && ' (усього буде видалено ' + cascade + ': ' + list(references!.cascade) + ')'}
          {tooMany && ' — недоступно: понад ' + references!.limit + ' записів'}</span></label>
      <label className="checkbox-label"><input type="radio" name="delete-mode" disabled={busy} checked={mode === 'replace'}
        onChange={() => setMode('replace')} /><span>Перепризначити пов’язані записи іншому запису цієї сутності</span></label>
      {mode === 'replace' && <RelationSelect label="Новий запис для пов’язаних" options={options} value={replacementId}
        change={value => setReplacementId(value ?? '')} />}
    </>}
    <div><button className="button outline small" type="button" disabled={busy} onClick={cancel}>Залишити запис</button>
      {remove && <button className="button destructive small" type="button" disabled={busy || !ready}
        onClick={() => void run(() => remove(linked === 0 ? undefined : choice))}>{confirm}</button>}</div>
  </section>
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

function CopyFieldButton({ title, status, value, prepare, announce, warn, icon: Icon = Copy }: {
  title: string; status: string; value: Value | undefined; prepare?: () => ReturnType<JournalText>
  announce: (text: string) => void; warn: (text: string) => void; icon?: typeof Copy
}) {
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const timer = useRef<number>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return <button type="button" className="copy-code copy-field" title={title} aria-label={title} disabled={busy}
    onClick={async () => {
      const prepared = prepare?.()
      setBusy(!!prepared)
      const ok = await copyText(prepared ? prepared.then(result => result.text) : value)
      setBusy(false)
      const warning = (await prepared)?.warning
      if (warning) warn(warning)
      announce(ok ? status : 'Не вдалося скопіювати')
      if (!ok) return
      setDone(true)
      clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setDone(false), 1500)
    }}>{done ? <Check size={14} /> : <Icon size={14} />}</button>
}
