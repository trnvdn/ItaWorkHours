import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import { CalendarDays, CircleCheck, Clock3, Database, GitCompareArrows, Menu, Plus, Search, Send, Settings2, SlidersHorizontal, X, Zap, CircleHelp, MoveHorizontal } from 'lucide-react'
import { EntityIcon, ErrorNotice, Modal } from './components'
import { formatDateInput, wallTime } from './timeInput'
import { RecordEditor } from './RecordEditor'
import type { Draft } from './RecordEditor'
import { SchemaEditor } from './SchemaEditor'
import { ViewDialog } from './ViewDialog'
import { WorkspaceTable } from './WorkspaceTable'
import { AppearanceEditor } from './AppearanceEditor'
import { ShortcutEditor } from './ShortcutEditor'
import { ItaSettingsEditor } from './ItaSettingsEditor'
import { PluCompare } from './PluCompare'
import { copyText } from './clipboard'
import { activeTransfer, itaPrefix, pluJournalReady, pluPrefix, pluText, prefixUnknown } from './plu'
import { PluTransferDialog } from './PluTransfer'
import type { ItaTask, JournalText, PluTransfer } from './plu'
import { bindingLabel, canInvokeWhileTyping, findShortcut, resolveBindings } from './shortcuts'
import { applyAppearance, defaultAppearance } from './appearance'
import type { Appearance } from './appearance'
import { durationFormats, sidebarModes, durationText, freshEntity, getValue, isBlank, localNow, newId, preferenceLabels, request, selectEntries, today, unavailableHint } from './model'
import { describeStat, statEvaluator } from './stats'
import { maxNonWorkingDays, nonWorkingText, parseNonWorkingDays } from './expression'
import type { Definition, DeleteResult, DurationFormat, Entity, Entry, Preferences, SidebarMode, SmartButton, Values, View, Workspace } from './model'
import { dateInputChecks, dateInputCorrections, defaultRules } from './dateBlocks'
import type { DateInputRules } from './dateBlocks'
import './App.css'

const settingsHelp = {
  appearance: 'Змінює кольори застосунку. Вибери готову тему або налаштуй власну палітру. Наприклад, для темного фону вибери «Графіт».',
  sidebar: 'Керує лівою панеллю з сутностями. Наприклад, «Згорнута, розкривається при наведенні» лишає вузьку смугу з іконками, а повну панель показує над таблицею, коли на неї наводиш курсор або переходиш клавіатурою.',
  clock: 'Змінює вигляд часу у формах і таблицях одразу після вибору. Наприклад, 16:30 стане 04:30 PM. У базі час зберігається у 24-годинному форматі.',
  search: 'Показує поле пошуку над таблицею. Наприклад, введи код ITA або слово з опису, щоб знайти запис.',
  totals: 'Показує кількість записів і сумарну тривалість. Наприклад, два записи по 45 хв дадуть підсумок 1 год 30 хв. Набір показників змінюється в налаштуваннях подання, там само можна задати вираз, наприклад «робочі дні, що минули, × 8 − відпрацьовано».',
  nonWorking: 'Дні, які не рахуються робочими у виразах workdays(…) у статистиці. Наприклад, державне свято у вівторок: 25.12.2026. Суботи й неділі неробочі завжди, тому додавати їх не потрібно.',
  buttons: 'Показує швидкі дії у формах і меню записів. Наприклад, «Додати час» у задачі відкриє журнал із підставленою задачею, а «Зараз» заповнить час у формі.',
  shortcuts: 'Комбінації працюють незалежно від розкладки. Наприклад, стандартна клавіша N відкриває новий запис і в українській розкладці, де вона друкує «т».',
  collapseGroups: 'Додає стрілки для згортання груп у поданнях із групуванням. Наприклад, можна сховати записи по завершеній задачі й залишити її заголовок.',
  duplicate: 'Додає кнопку копіювання у формі редагування. Наприклад, можна створити новий запис із тим самим описом і задачею та змінити його час.',
} satisfies Record<keyof typeof preferenceLabels | 'clock' | 'appearance' | 'sidebar' | 'nonWorking', string>

/** Скільки записів сервер приймає за одне перенесення. */
const maxTransfer = 200

function TransferBar({ rows, pending, format, pick, cancel, transfer }: {
  rows: Entry[]; pending: string[]; format?: DurationFormat
  pick: (ids: string[]) => void; cancel: () => void; transfer: (ids: string[]) => void
}) {
  const minutes = rows.reduce((sum, row) => {
    const start = wallTime(row.values.start), end = wallTime(row.values.end)
    return start === null || end === null ? sum : sum + Math.max(0, end - start) / 60_000
  }, 0)
  const tooMany = rows.length > maxTransfer
  return <div className="transfer-bar" role="region" aria-label="Перенесення в ITA">
    <span role="status">{rows.length ? <>Обрано: <strong>{rows.length}</strong>, {durationText(minutes, format)}</> : 'Позначте записи або цілі дні'}
      {tooMany && '. За раз можна перенести не більше ' + maxTransfer + '.'}</span>
    <button className="button ghost small" type="button" disabled={!pending.length} onClick={() => pick(pending)}>Обрати не передані: {pending.length}</button>
    <button className="button outline small push-right" type="button" onClick={cancel}>Скасувати</button>
    <button className="button primary small" type="button" disabled={!rows.length || tooMany} onClick={() => transfer(rows.map(row => row.id))}>
      Переглянути й перенести{rows.length > 0 && ': ' + rows.length}</button>
  </div>
}

function SettingsHelp({ label, text }: { label: string; text: string }) {
  const id = useId()
  return <span className="settings-help">
    <button className="settings-help-button" type="button" aria-label={'Довідка: ' + label} aria-describedby={id}>
      <CircleHelp size={16} />
    </button>
    <span className="settings-tooltip" id={id} role="tooltip">{text}</span>
  </span>
}

function PreferencesDialog({ preferences, close, save, saveClock, previewAppearance }: {
  preferences: Preferences; close: () => void; save: (value: Preferences) => Promise<void>
  saveClock: (use12HourClock: boolean) => Promise<void>
  previewAppearance: (appearance: Appearance) => void
}) {
  const [values, setValues] = useState(preferences)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [clockBusy, setClockBusy] = useState(false)
  const [daysText, setDaysText] = useState(() => nonWorkingText(preferences.nonWorkingDays))
  const tabs = [['general', 'Загальні'], ['shortcuts', 'Скорочення'], ['ita', 'Інтеграція ITA']] as const
  const [tab, setTab] = useState<(typeof tabs)[number][0]>('general')
  const formId = useId()
  async function changeClock(use12HourClock: boolean) {
    if (clockBusy || busy) return
    setClockBusy(true)
    setError('')
    try {
      await saveClock(use12HourClock)
      setValues(current => ({ ...current, use12HourClock }))
    } catch (issue) { setError((issue as Error).message) }
    finally { setClockBusy(false) }
  }
  return <Modal title="Налаштування" close={() => { if (!busy && !clockBusy) close() }}>
      <div className="modal-body editor-stack">
        <div className="editor-tabs" role="tablist" aria-label="Розділи налаштувань">
          {tabs.map(([id, label], index) =>
            <button type="button" role="tab" key={id} id={formId + '-' + id}
              disabled={busy || clockBusy}
              className={tab === id ? 'selected' : undefined} tabIndex={tab === id ? 0 : -1}
              aria-selected={tab === id} aria-controls={formId + '-panel'} onClick={() => setTab(id)}
              onKeyDown={event => {
                if (event.code !== 'ArrowLeft' && event.code !== 'ArrowRight') return
                event.preventDefault()
                const offset = event.code === 'ArrowRight' ? 1 : -1
                const next = tabs[(index + offset + tabs.length) % tabs.length][0]
                setTab(next)
                document.getElementById(formId + '-' + next)?.focus()
              }}>{label}</button>)}
        </div>
        <ErrorNotice error={error} />
        <div className="editor-stack" role="tabpanel" id={formId + '-panel'} aria-labelledby={formId + '-' + tab}>
        {tab === 'ita' ? <ItaSettingsEditor help={<SettingsHelp label="Інтеграція ITA"
          text="Дозволяє шукати задачі в ITA та порівнювати журнал із PLU. Наприклад, введи код задачі у формі й скористайся пошуком в ITA." />} /> :
        <form id={formId} className="editor-stack" onSubmit={async event => {
          event.preventDefault()
          if (clockBusy || busy) return
          const days = parseNonWorkingDays(daysText)
          if ('error' in days) { setError(days.error); return }
          setBusy(true)
          try { await save({ ...values, nonWorkingDays: days.dates.length ? days.dates : null }) }
          catch (issue) { setError((issue as Error).message); setBusy(false) }
        }}>
        {tab === 'general' ? <>
        <AppearanceEditor value={values.appearance ?? defaultAppearance}
          help={<SettingsHelp label="Оформлення" text={settingsHelp.appearance} />}
          change={appearance => {
            setValues(current => ({ ...current, appearance }))
            previewAppearance(appearance)
          }} />
        <fieldset className="time-format">
          <legend>Формат часу <SettingsHelp label="Формат часу" text={settingsHelp.clock} /></legend>
          <div className="time-format-options">
            <label><input type="radio" name="time-format" checked={values.use12HourClock} disabled={clockBusy || busy}
              onChange={() => void changeClock(true)} /> 12 годин</label>
            <label><input type="radio" name="time-format" checked={!values.use12HourClock} disabled={clockBusy || busy}
              onChange={() => void changeClock(false)} /> 24 години</label>
          </div>
        </fieldset>
        <div className="field-label">
          <div className="preference-row">
            <label htmlFor={formId + '-duration'}>Формат тривалості</label>
            <SettingsHelp label="Формат тривалості"
              text="Змінює відображення тривалості в записах і підсумках. Наприклад, 90 хвилин можна показати як 1.5 або як 1 година 30 хв." />
          </div>
          <select id={formId + '-duration'} value={values.durationFormat ?? 'words'} onChange={event => {
            const durationFormat = event.target.value as DurationFormat
            setValues(current => ({ ...current, durationFormat }))
          }}>
            {Object.entries(durationFormats).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>
        <div className="field-label">
          <div className="preference-row">
            <label htmlFor={formId + '-sidebar'}>Ліва панель</label>
            <SettingsHelp label="Ліва панель" text={settingsHelp.sidebar} />
          </div>
          <select id={formId + '-sidebar'} value={values.sidebarMode ?? 'open'} onChange={event => {
            const sidebarMode = event.target.value as SidebarMode
            setValues(current => ({ ...current, sidebarMode }))
          }}>
            {Object.entries(sidebarModes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>
        <div className="field-label">
          <div className="preference-row">
            <label htmlFor={formId + '-days'}>Неробочі дні</label>
            <SettingsHelp label="Неробочі дні" text={settingsHelp.nonWorking} />
          </div>
          <textarea id={formId + '-days'} rows={3} spellCheck={false} value={daysText} onChange={event => setDaysText(event.target.value)}
            placeholder={'25.12.2026\n2026-12-31'} aria-describedby={formId + '-days-hint'} />
          <span className="muted" id={formId + '-days-hint'}>Неробочі дні, по одній даті в рядку від ДД.ММ.РРРР або РРРР-ММ-ДД (до {maxNonWorkingDays}).</span>
        </div>
        <fieldset className="date-input-settings">
          <legend>Введення дати й часу <SettingsHelp label="Введення дати й часу"
            text="Керує полями дати й часу. Блоки (день, місяць, рік, години, хвилини) перевіряються окремо. Наприклад, 31.02 буде відхилено або виправлено на 28.02 чи 29.02 залежно від налаштування." /></legend>
          <label className="field-label">Коли перевіряти блок
            <select value={values.dateInputCheck ?? defaultRules.dateInputCheck} onChange={event =>
              setValues(current => ({ ...current, dateInputCheck: event.target.value as DateInputRules['dateInputCheck'] }))}>
              {Object.entries(dateInputChecks).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
          <label className="field-label">Якщо значення блоку неправильне
            <select value={values.dateInputCorrection ?? defaultRules.dateInputCorrection} onChange={event =>
              setValues(current => ({ ...current, dateInputCorrection: event.target.value as DateInputRules['dateInputCorrection'] }))}>
              {Object.entries(dateInputCorrections).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
          <label className="checkbox-label"><input type="checkbox"
            checked={values.dateInputAutoAdvance ?? defaultRules.dateInputAutoAdvance} onChange={event =>
              setValues(current => ({ ...current, dateInputAutoAdvance: event.target.checked }))} />
            <span>Переходити до наступного блоку після заповнення</span></label>
        </fieldset>
        {Object.entries(preferenceLabels).filter(([key]) => key !== 'shortcuts').map(([key, label]) => {
          const field = key as keyof typeof preferenceLabels
          const id = formId + '-' + field
          return <div className="preference-row" key={field}>
            <label htmlFor={id} className="checkbox-label">
              <input id={id} type="checkbox" checked={values[field]} onChange={event =>
                setValues({ ...values, [field]: event.target.checked })} />
              <span>{label}</span>
            </label>
            <SettingsHelp label={label} text={settingsHelp[field]} />
          </div>
        })}
        </> : <>
          <div className="preference-row">
            <label className="checkbox-label"><input type="checkbox" checked={values.shortcuts}
              onChange={event => setValues({ ...values, shortcuts: event.target.checked })} /> Увімкнути скорочення</label>
            <SettingsHelp label="Клавіатурні скорочення" text={settingsHelp.shortcuts} />
          </div>
          <ShortcutEditor bindings={values.shortcutBindings}
            change={shortcutBindings => setValues(current => ({ ...current, shortcutBindings }))} />
        </>}
        </form>}
        </div>
      </div>
      <footer className="modal-footer"><button className="button outline" type="button" disabled={busy || clockBusy}
        onClick={close}>{tab === 'ita' ? 'Закрити' : 'Скасувати'}</button>
        {tab !== 'ita' && <button type="submit" form={formId} className="button primary" disabled={busy || clockBusy}>{busy ? 'Збереження…' : 'Зберегти'}</button>}</footer>
  </Modal>
}

function ViewSummary({ entity, records, filtered, view, durationFormat, workspace, localDate }: {
  entity: Entity; records: Entry[]; filtered: Entry[]; view: View; durationFormat?: DurationFormat
  workspace: Workspace; localDate: string
}) {
  if (view.stats) {
    const items = view.stats.filter(stat => stat.enabled)
    const display = statEvaluator(view.stats, entity.definition.fields, records, filtered, workspace, localDate)
    return items.length ? <div className="summary-grid custom">
      {items.map((stat, index) => {
        const { text, error } = display(stat)
        return <div key={stat.id} className={'summary-item' + (index === items.length - 1 ? ' summary-total' : '')}
          title={error ? stat.title + ': ' + error : describeStat(stat, entity.definition.fields, workspace)}>
          <p>{stat.title}</p><strong>{text}</strong>
        </div>
      })}
    </div> : null
  }
  const duration = entity.definition.fields.find(field => field.type === 'duration')
  const minutes = duration ? filtered.reduce((sum, entry) => sum + Number(getValue(duration, entry.values) ?? 0), 0) : 0
  const group = entity.definition.fields.find(field => field.id === view.groupBy)
  const groups = group ? new Set(filtered.map(entry => {
    const value = getValue(group, entry.values)
    return JSON.stringify(Array.isArray(value) ? [...value].sort() : value)
  })).size : 0
  return <div className="summary-grid">
    <div className="summary-item"><p>Усього записів</p><strong>{records.length}</strong></div>
    <div className="summary-item"><p>У поданні</p><strong>{filtered.length}</strong></div>
    <div className="summary-item summary-total">
      <p>{duration ? 'Загальна тривалість' : group ? 'Групи в поданні' : 'Збережені подання'}</p>
      <strong>{duration ? durationText(minutes, durationFormat) : group ? groups : entity.definition.views.length}</strong>
    </div>
  </div>
}

const sortEntities = (entities: Entity[]) => [...entities].sort((a, b) =>
  Number(b.id === 'journal') - Number(a.id === 'journal') || Number(b.id === 'tasks') - Number(a.id === 'tasks'))

function relatedRecordId(entity: Entity, entry: Entry, targetId: string, workspace: Workspace) {
  for (const field of entity.definition.fields) {
    if ((field.type !== 'relation' && field.type !== 'multiRelation') || field.targetEntityId !== targetId) continue
    const value = entry.values[field.id]
    const id = Array.isArray(value) ? value[0] : value
    if (typeof id === 'string' && workspace.records.some(row => row.id === id && row.entityId === targetId)) return id
  }
}

function HeaderClock({ use12HourClock }: { use12HourClock: boolean }) {
  const [instant, setInstant] = useState(() => new Date())
  useEffect(() => {
    let timer = 0
    const schedule = () => { timer = window.setTimeout(tick, 60_000 - Date.now() % 60_000) }
    const tick = () => { setInstant(new Date()); schedule() }
    schedule()
    return () => window.clearTimeout(timer)
  }, [])
  const local = localNow(instant)
  return <time className="top-clock" dateTime={local} aria-label="Поточний час">{formatDateInput(local, use12HourClock).slice(11)}</time>
}

export default function App() {
  const [workspace, replaceWorkspace] = useState<Workspace | null>(null)
  const workspaceRevision = useRef(0)
  function setWorkspace(update: (current: Workspace | null) => Workspace | null) {
    workspaceRevision.current++
    replaceWorkspace(update)
  }
  const [entityId, setEntityId] = useState('journal')
  const [viewIds, setViewIds] = useState<Record<string, string>>({})
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const searchInput = useRef<HTMLInputElement>(null)
  const recordsTable = useRef<HTMLTableElement>(null)
  const copyRow = useRef<(entry: Entry) => void>(null)
  const [schema, setSchema] = useState<Entity | null>(null)
  const [viewDraft, setViewDraft] = useState<{ view: View; existing: boolean } | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [duplicateKey, setDuplicateKey] = useState(0)
  const [revealCount, setRevealCount] = useState(0)
  const [settings, setSettings] = useState(false)
  const [pluOpen, setPluOpen] = useState(false)
  const [transfers, setTransfers] = useState<PluTransfer[]>([])
  const [transferIds, setTransferIds] = useState<string[] | null>(null)
  const [picked, setPicked] = useState<string[] | null>(null)
  const [appearancePreview, setAppearancePreview] = useState<Appearance | null>(null)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [peek, setPeek] = useState(false)
  const peekTimer = useRef<number>(undefined)
  const sidebarMode = workspace?.preferences.sidebarMode ?? 'open'
  useEffect(() => () => window.clearTimeout(peekTimer.current), [])
  function peekSidebar(show: boolean) {
    window.clearTimeout(peekTimer.current)
    if (!show) setPeek(false)
    else peekTimer.current = window.setTimeout(() => setPeek(true), 150)
  }
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const itaPrefixes = useRef(new Map<string, Promise<string>>())
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [instant, setInstant] = useState(() => new Date())
  const appearance = appearancePreview ?? workspace?.preferences.appearance ?? defaultAppearance
  useLayoutEffect(() => { applyAppearance(appearance) }, [appearance])

  useEffect(() => {
    const timer = setInterval(() => setInstant(new Date()), 30_000)
    return () => clearInterval(timer)
  }, [])

  async function refreshTransfers() {
    // Без протоколу лише немає підказок: повторне перенесення забороняє сервер.
    const rows = await request<PluTransfer[]>('/ita/plu/transfers').catch(() => null)
    if (rows) setTransfers(rows)
  }
  const refreshWorkspace = useEffectEvent(async (signal: AbortSignal, showError: boolean) => {
    void refreshTransfers()
    try {
      while (!signal.aborted) {
        const revision = workspaceRevision.current
        const data = await request<Workspace>('/workspace', 'GET', undefined, signal)
        if (revision !== workspaceRevision.current) continue
        if (!signal.aborted) replaceWorkspace(data)
        return
      }
    } catch (issue) {
      if (!signal.aborted && (showError || !workspace)) setError((issue as Error).message)
    }
  })
  useEffect(() => {
    let active: AbortController | undefined
    const refresh = (showError = false) => {
      active?.abort()
      const request = new AbortController()
      active = request
      void refreshWorkspace(request.signal, showError).finally(() => {
        if (active === request) active = undefined
      })
    }
    const onReturn = () => { if (!document.hidden) refresh() }
    const onReload = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.code !== 'KeyR') return
      event.preventDefault()
      if (!event.repeat) refresh(true)
    }
    refresh(true)
    const changes = new EventSource('/api/workspace/changes')
    changes.onopen = onReturn
    changes.onmessage = onReturn
    window.addEventListener('focus', onReturn)
    window.addEventListener('ita-workspace-activate', onReturn)
    document.addEventListener('visibilitychange', onReturn)
    window.addEventListener('keydown', onReload)
    return () => {
      changes.close()
      active?.abort()
      window.removeEventListener('focus', onReturn)
      window.removeEventListener('ita-workspace-activate', onReturn)
      document.removeEventListener('visibilitychange', onReturn)
      window.removeEventListener('keydown', onReload)
    }
  }, [loadAttempt])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 3200)
    return () => clearTimeout(timer)
  }, [notice])

  const entity = workspace?.entities.find(item => item.id === entityId) ?? workspace?.entities[0]
  const view = entity?.definition.views.find(item => item.id === viewIds[entity.id]) ?? entity?.definition.views[0]
  const filtered = workspace && entity && view
    ? selectEntries(entity, view, workspace.preferences.search ? search : '', workspace, today(instant)) : []
  const selectedEntry = filtered.find(item => item.id === selectedEntryId)
  const dialogOpen = !!(schema || viewDraft || draft || settings || pluOpen || transferIds)
  const compactWidth = workspace?.preferences.compactWidth ?? false
  useLayoutEffect(() => {
    if (dialogOpen) return
    const row = recordsTable.current?.querySelector<HTMLTableRowElement>('tr[data-selected]')
    if (!row) return
    row.focus({ preventScroll: true })
    const { top, bottom, height } = row.getBoundingClientRect()
    if (top < 64 || bottom > innerHeight) scrollBy({ top: top + height / 2 - innerHeight / 2 })
  }, [entity?.id, view?.id, dialogOpen, revealCount])

  function selectEntity(id: string) {
    setEntityId(id)
    setSelectedEntryId(null)
    setSearch('')
    setMobileOpen(false)
    setError('')
  }
  function create(target = entity, values: Values = {}) {
    if (!target) return
    // Недоступні для зміни поля не переносимо в нові записи: зняти їх користувач не зміг би.
    const fixed = new Set(target.definition.fields.filter(field => unavailableHint(target, field)).map(field => field.id))
    setDraft({ entity: target, values: Object.fromEntries(Object.entries(values).filter(([id]) => !fixed.has(id))) })
  }
  function edit(entry: Entry, confirmDelete = false) {
    const target = workspace?.entities.find(item => item.id === entry.entityId)
    if (target) setDraft({ entity: target, entry, values: entry.values, confirmDelete })
  }
  function showEntry(id: string, target: Entity, targetView: View, query: string, records: Entry[], hiddenNotice: string) {
    if (!workspace) return
    setSelectedEntryId(id)
    setRevealCount(count => count + 1)
    const visible = selectEntries(target, targetView, workspace.preferences.search ? query : '', { ...workspace, records }, today(instant))
    if (!visible.some(item => item.id === id)) setNotice(hiddenNotice)
  }
  function goToEntity(id: string) {
    const target = workspace?.entities.find(item => item.id === id)
    const targetView = target && (target.definition.views.find(item => item.id === viewIds[id]) ?? target.definition.views[0])
    const related = workspace && entity && selectedEntry && target && id !== entity.id
      ? relatedRecordId(entity, selectedEntry, id, workspace) : undefined
    selectEntity(id)
    if (workspace && target && targetView && related) showEntry(related, target, targetView, '', workspace.records,
      'Пов’язаний запис приховано фільтрами подання «' + targetView.name + '»')
  }
  function showSaved(saved: Entry, target: Entity, targetView: View, query: string) {
    if (!workspace) return
    showEntry(saved.id, target, targetView, query, [...workspace.records.filter(row => row.id !== saved.id), saved],
      'Запис збережено, але подання «' + targetView.name + '» або пошук його не показують')
  }

  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (!workspace?.preferences.shortcuts || event.defaultPrevented) return
    const action = findShortcut(workspace.preferences.shortcutBindings, event)
    if (!action || (event.repeat && action !== 'next' && action !== 'previous' && action !== 'rowNext' && action !== 'rowPrevious')) return
    const editing = event.target instanceof HTMLElement && !!event.target.closest('input, textarea, select, [contenteditable]')

    if (action === 'save') {
      if (editing && !canInvokeWhileTyping(event)) return
      const activeDialog = Array.from(document.querySelectorAll('dialog[open]')).at(-1)
      const submit = activeDialog
        ? activeDialog.querySelector<HTMLButtonElement>('.modal-footer button[type="submit"]')
        : document.activeElement?.closest('.inline-record-form')?.querySelector<HTMLButtonElement>('button[type="submit"]')
      if (submit?.form && !submit.disabled) {
        event.preventDefault()
        submit.form.requestSubmit(submit)
      }
      return
    }

    if (dialogOpen || document.querySelector('dialog[open]')) return
    if (action === 'clearSearch' && event.target === searchInput.current && search && canInvokeWhileTyping(event)) {
      event.preventDefault()
      setSearch('')
      return
    }
    if ((action === 'nextEntity' || action === 'previousEntity') && workspace.entities.length > 1 && entity
      && (!editing || event.target === searchInput.current) && !(event.target instanceof Element && event.target.closest('.inline-record-form'))) {
      event.preventDefault()
      const ordered = sortEntities(workspace.entities)
      const index = ordered.findIndex(item => item.id === entity.id)
      goToEntity(ordered[(index + (action === 'nextEntity' ? 1 : ordered.length - 1)) % ordered.length].id)
      return
    }
    if (editing) return

    switch (action) {
      case 'rowNext':
      case 'rowPrevious': {
        const rows = Array.from(recordsTable.current?.querySelectorAll<HTMLTableRowElement>('tr[data-record-row]') ?? [])
        const index = event.target instanceof HTMLTableRowElement ? rows.indexOf(event.target) : -1
        const target = rows[index + (action === 'rowNext' ? 1 : -1)]
        if (index < 0 || !target) break
        event.preventDefault()
        target.focus()
        break
      }
      case 'next':
      case 'previous': {
        const rows = Array.from(recordsTable.current?.querySelectorAll<HTMLTableRowElement>('tr[data-record-row]') ?? [])
        if (!rows.length) break
        event.preventDefault()
        const current = rows.findIndex(row => row.hasAttribute('data-selected'))
        const next = current < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, current + (action === 'next' ? 1 : -1)))
        rows[next].focus()
        break
      }
      case 'copyField':
        if (selectedEntry && event.target instanceof HTMLTableRowElement && !window.getSelection()?.toString()) {
          event.preventDefault()
          copyRow.current?.(selectedEntry)
        }
        break
      case 'edit':
        event.preventDefault()
        if (selectedEntry) edit(selectedEntry)
        break
      case 'delete':
        if (selectedEntry) {
          event.preventDefault()
          edit(selectedEntry, true)
        }
        break
      case 'create':
        event.preventDefault()
        create()
        break
      case 'duplicate':
        event.preventDefault()
        if (selectedEntry && workspace.preferences.duplicate) create(entity, selectedEntry.values)
        break
      case 'settings':
        event.preventDefault()
        setMobileOpen(false)
        setSettings(true)
        break
      case 'search':
        if (workspace.preferences.search) {
          event.preventDefault()
          searchInput.current?.focus()
        }
        break
      case 'journal':
      case 'tasks':
        event.preventDefault()
        goToEntity(action)
        break
      case 'view':
        if (view) {
          event.preventDefault()
          setViewDraft({ view, existing: true })
        }
        break
    }
  })
  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleShortcut(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  async function saveSchema(target: Entity, definition: Definition) {
    const result = await request<{ entity: Entity; records: Entry[] }>('/entities/' + target.id, target.version ? 'PUT' : 'POST', {
      version: target.version || null, definition,
    })
    setWorkspace(current => current && ({
      ...current,
      entities: current.entities.some(item => item.id === target.id)
        ? current.entities.map(item => item.id === target.id ? result.entity : item) : [...current.entities, result.entity],
      records: current.records.map(item => result.records.find(row => row.id === item.id) ?? item),
    }))
    setNotice('Налаштування збережено')
    return result.entity
  }

  async function storeEntry(target: Entity, values: Values, entry?: Entry) {
    const path = '/entities/' + target.id + '/records' + (entry ? '/' + entry.id : '')
    const cleaned = target.id === 'tasks' && !isBlank(values.pluPrefix) ? { ...values, pluPrefix: pluPrefix(values.pluPrefix) || null } : values
    const saved = await request<Entry>(path, entry ? 'PUT' : 'POST', { values: cleaned, version: entry?.version })
    setWorkspace(current => current && ({
      ...current, records: current.records.some(row => row.id === saved.id)
        ? current.records.map(row => row.id === saved.id && row.version <= saved.version ? saved : row)
        : [saved, ...current.records],
    }))
    return saved
  }

  async function saveEntry(target: Entity, values: Values, entry?: Entry) {
    const saved = await storeEntry(target, values, entry)
    setNotice('Запис збережено')
    return saved
  }

  async function findPrefix(task: Entry) {
    const { source } = await request<{ source: string }>('/ita/settings')
    if (source === 'none') return ''
    const prefix = itaPrefix(await request<ItaTask>('/ita/tasks/lookup', 'POST', { code: String(task.values.code) }, AbortSignal.timeout(10_000)))
    const tasks = workspace?.entities.find(item => item.id === 'tasks')
    if (prefix && tasks?.definition.fields.some(field => field.id === 'pluPrefix')) {
      // Задачу могли щойно змінити. Префікс уже відомий до кінця сеансу, тож копіювання від цього не залежить.
      await storeEntry(tasks, { ...task.values, pluPrefix: prefix }, task).catch(() => {})
    }
    return prefix
  }

  const journalText: JournalText = async (value, taskId) => {
    const task = workspace?.records.find(record => record.id === taskId)
    if (!task || !prefixUnknown(value, task)) return { text: pluText(value, task) }
    const key = task.id + '/' + task.values.code
    let search = itaPrefixes.current.get(key)
    if (!search) {
      search = findPrefix(task)
      itaPrefixes.current.set(key, search)
    }
    try {
      const prefix = await search
      return { text: pluText(value, { ...task, values: { ...task.values, pluPrefix: prefix } }) }
    } catch (issue) {
      itaPrefixes.current.delete(key)
      const reason = (issue as Error).name === 'TimeoutError' ? 'ITA не відповіла вчасно.' : (issue as Error).message
      return { text: pluText(value, task), warning: 'Опис скопійовано без перевірки префікса. ' + reason }
    }
  }

  async function copyJournal(entry: Entry) {
    const prepared = journalText(entry.values.text, entry.values.task)
    if (prefixUnknown(entry.values.text, workspace?.records.find(record => record.id === entry.values.task))) setNotice('Готую опис: перевіряю префікс в ITA…')
    const ok = await copyText(prepared.then(result => result.text))
    setNotice(ok ? (await prepared).warning ?? 'Опис скопійовано' : 'Не вдалося скопіювати')
  }

  async function saveTableLayout(input: { compactWidth: boolean } | { viewKey: string; fieldId: string; width: number }) {
    try {
      await request('/preferences/table-layout', 'PUT', input)
      setWorkspace(current => {
        if (!current) return current
        const preferences = current.preferences
        return { ...current, preferences: 'compactWidth' in input ? { ...preferences, compactWidth: input.compactWidth }
          : { ...preferences, columnWidths: { ...preferences.columnWidths,
            [input.viewKey]: { ...preferences.columnWidths?.[input.viewKey], [input.fieldId]: input.width },
          } } }
      })
    } catch (issue) { setError((issue as Error).message) }
  }

  async function runButton(entry: Entry, button: SmartButton) {
    if (!workspace || working) return
    const target = workspace.entities.find(item => item.id === (button.action === 'create' ? button.targetEntityId : entry.entityId))
    if (!target) return
    const values: Values = {}
    for (const field of button.assignments) {
      if (field.source === 'current') {
        const definition = target.definition.fields.find(item => item.id === field.fieldId)
        values[field.fieldId] = definition?.type === 'multiRelation' ? [entry.id] : entry.id
      } else if (field.source === 'now') values[field.fieldId] = localNow()
      else if (field.source === 'today') values[field.fieldId] = today()
      else values[field.fieldId] = field.value ?? null
    }
    if (button.action === 'create') { create(target, values); return }
    setWorking(true)
    setError('')
    try { await saveEntry(target, { ...entry.values, ...values }, entry) }
    catch (issue) { setError((issue as Error).message) }
    finally { setWorking(false) }
  }

  if (!workspace || !entity || !view) return <main className="loading-state">
    <div className="brand-icon"><Clock3 size={21} /></div><h1>ITA WorkHours</h1>
    <ErrorNotice error={error} />
    {error ? <button className="button outline" onClick={() => { setError(''); setLoadAttempt(attempt => attempt + 1) }}>Повторити</button>
      : <><p className="muted" role="status">Завантаження робочого простору…</p>
        <div className="loading-ledger" aria-hidden="true"><span /><span /><span /></div></>}
  </main>

  const records = workspace.records.filter(row => row.entityId === entity.id)
  const searchShortcut = resolveBindings(workspace.preferences.shortcutBindings).search[0]
  const activeFilters = view.filters?.length ?? 0
  const sortedEntities = sortEntities(workspace.entities)
  const rail = sidebarMode !== 'open' && !(sidebarMode === 'hover' && peek)
  const railTitle = (text: string) => rail ? text : undefined
  return <div className={'layout' + (sidebarMode !== 'open' ? ' sidebar-' + sidebarMode : '')}>
    {mobileOpen && <button className="mobile-scrim" aria-label="Закрити навігацію" onClick={() => setMobileOpen(false)} />}
    <aside className={'sidebar' + (mobileOpen ? ' mobile-open' : '') + (rail ? ' rail' : '')}
      onMouseEnter={sidebarMode === 'hover' ? () => peekSidebar(true) : undefined}
      onMouseLeave={sidebarMode === 'hover' ? () => peekSidebar(false) : undefined}
      onFocus={sidebarMode === 'hover' ? event => { if (event.target.matches(':focus-visible')) peekSidebar(true) } : undefined}
      onBlur={sidebarMode === 'hover' ? event => { if (!event.currentTarget.contains(event.relatedTarget)) peekSidebar(false) } : undefined}>
      <div className="brand" title={railTitle('ITA WorkHours')}><div className="brand-icon"><Clock3 size={19} /></div><strong>ITA WorkHours</strong></div>
      <div className="nav-heading"><span className="nav-label">Сутності</span>
        <button className="button icon ghost" title="Нова сутність" aria-label="Нова сутність" onClick={() => { setMobileOpen(false); setSchema(freshEntity()) }}><Plus size={17} /></button></div>
      <nav aria-label="Сутності" className="entity-nav">
        {sortedEntities.map(item => <button key={item.id} className={item.id === entity.id ? 'current' : ''}
          aria-current={item.id === entity.id ? 'page' : undefined} title={railTitle(item.definition.name)} onClick={() => selectEntity(item.id)}>
          <EntityIcon name={item.definition.icon} /><span>{item.definition.name}</span>
        </button>)}
      </nav>
      <div className="sidebar-footer">
        <button className="button ghost" title={railTitle('Налаштування')} onClick={() => { setMobileOpen(false); setSettings(true) }}><Settings2 size={17} /> <span>Налаштування</span></button>
        <div className="storage" title={railTitle('Локальна SQLite')}><Database size={15} /> <span>Локальна SQLite</span></div>
      </div>
    </aside>
    <div className="main-layout">
      <header className="topbar">
        <button className="button icon ghost mobile-toggle" aria-label="Відкрити навігацію" onClick={() => setMobileOpen(true)}><Menu size={20} /></button>
        <div className="topbar-title">Робочий простір</div>
        <div className="top-date"><CalendarDays size={16} /> <HeaderClock use12HourClock={workspace.preferences.use12HourClock} />{instant.toLocaleDateString('uk-UA', {
          day: 'numeric', month: 'long', year: 'numeric',
        })}</div>
      </header>
      <main className={'content' + (compactWidth ? ' compact' : '')}>
        <header className="entity-header">
          <div className="entity-title">
            <h1>{entity.definition.name}</h1>
            <p>{entity.id === 'journal' ? 'Облік робочого часу' : entity.id === 'tasks' ? 'Задачі та пов’язані записи' : 'Записи та подання'}</p>
          </div>
          <button className="button primary" onClick={() => create()}><Plus size={18} /> Новий запис</button>
        </header>
        <ErrorNotice error={error} />
        <section className="data-card" aria-label="Таблиця записів">
          <div className="data-heading">
            <div className="table-title"><h2>Записи</h2>
              {view.timeZone && <span className="view-zone-badge" title={view.timeZone.source + ' → ' + view.timeZone.target}>
                {view.timeZone.target}</span>}
            </div>
            {workspace.preferences.totals && <ViewSummary entity={entity} records={records} filtered={filtered} view={view}
              durationFormat={workspace.preferences.durationFormat} workspace={workspace} localDate={today(instant)} />}
          </div>
          <div className="view-toolbar">
            <nav className="view-nav" aria-label="Подання">
              {entity.definition.views.map(item => <button key={item.id} className={view.id === item.id ? 'active' : ''}
                aria-current={view.id === item.id ? 'true' : undefined} onClick={() => {
                  setViewIds(current => ({ ...current, [entity.id]: item.id })); setSearch(''); setSelectedEntryId(null)
                }}>{item.name}</button>)}
              <button className="add-view" title="Нове подання" aria-label="Нове подання" onClick={() => setViewDraft({
                existing: false, view: { id: newId(), name: '', columns: [...view.columns] },
              })}><Plus size={17} /></button>
            </nav>
            <div className="view-tools">
              <button className="button outline small" type="button" aria-pressed={!compactWidth}
                title="Широка робоча область" onClick={() => void saveTableLayout({ compactWidth: !compactWidth })}>
                <MoveHorizontal size={15} /> Широка область</button>
              {workspace.preferences.search && <div className="search">
                <Search size={16} /><input ref={searchInput} aria-label="Пошук записів" placeholder="Пошук" value={search} onChange={event => setSearch(event.target.value)} />
                {search ? <button className="button icon ghost" aria-label="Очистити пошук" onClick={() => setSearch('')}><X size={14} /></button> :
                  workspace.preferences.shortcuts && searchShortcut && <kbd>{bindingLabel(searchShortcut)}</kbd>}
              </div>}
              <button className="button outline small" aria-label="Налаштувати подання" onClick={() => setViewDraft({ view, existing: true })}>
                <SlidersHorizontal size={15} /> <span>Подання</span>{activeFilters > 0 && <span className="count">{activeFilters}</span>}
              </button>
              {pluJournalReady(entity) && <button className="button outline small" type="button" aria-pressed={!!picked}
                onClick={() => setPicked(picked ? null : [])}><Send size={15} /> Перенести в ITA</button>}
              {pluJournalReady(entity) && <button className="button outline small" onClick={() => setPluOpen(true)}>
                <GitCompareArrows size={15} /> Порівняти з PLU</button>}
              <button className="button outline small schema-button" onClick={() => setSchema(entity)}>
                <Settings2 size={15} /> Схема сутності
              </button>
            </div>
          </div>
          {picked && pluJournalReady(entity) && <TransferBar rows={filtered.filter(row => picked.includes(row.id))} format={workspace.preferences.durationFormat}
            pending={filtered.filter(row => row.values.transferred !== true && !transfers.some(item => item.recordId === row.id && activeTransfer(item))).map(row => row.id)}
            pick={setPicked} cancel={() => setPicked(null)} transfer={setTransferIds} />}
          <WorkspaceTable key={entity.id + '/' + view.id} entity={entity} view={view} workspace={workspace} entries={filtered} allCount={records.length}
            selectedEntryId={selectedEntryId} selectEntry={setSelectedEntryId} tableRef={recordsTable} copyRef={copyRow} copyJournal={copyJournal} 
            transfer={pluJournalReady(entity) ? id => setTransferIds([id]) : undefined} picked={pluJournalReady(entity) ? picked : null}
            pick={(ids, value) => setPicked(list => value ? [...new Set([...list ?? [], ...ids])] : (list ?? []).filter(id => !ids.includes(id)))}
            saveWidth={(fieldId, width) => void saveTableLayout({ viewKey: entity.id + '/' + view.id, fieldId, width })}
            create={() => create()} edit={edit} saveInline={async (values, entry) => {
              const saved = await saveEntry(entity, values, entry)
              showSaved(saved, entity, view, search)
              return saved
            }}
            runButton={(row, button) => void runButton(row, button)} busy={working} />
          {records.length > 0 && workspace.preferences.buttons && entity.definition.buttons.length > 0 && <footer className="data-footer">
            <span><Zap size={14} /> Дії доступні в меню запису</span></footer>}
        </section>
      </main>
    </div>
    {schema && <SchemaEditor entity={schema} workspace={workspace} close={() => setSchema(null)} save={async definition => {
      await saveSchema(schema, definition)
      selectEntity(schema.id)
      setSchema(null)
    }} />}
    {viewDraft && <ViewDialog entity={entity} initial={viewDraft.view} existing={viewDraft.existing} workspace={workspace}
      close={() => setViewDraft(null)} save={async (updated, remove) => {
        const views = remove ? entity.definition.views.filter(item => item.id !== updated.id) : viewDraft.existing
          ? entity.definition.views.map(item => item.id === updated.id ? updated : item) : [...entity.definition.views, updated]
        await saveSchema(entity, { ...entity.definition, views })
        setViewIds(current => ({ ...current, [entity.id]: remove ? views[0].id : updated.id }))
        setViewDraft(null)
      }} />}
    {pluOpen && <PluCompare workspace={workspace} close={() => setPluOpen(false)} edit={edit} journalText={journalText}
      transfers={transfers} refresh={() => void refreshTransfers()} />}
    {draft && <RecordEditor key={duplicateKey} draft={draft} workspace={workspace} close={() => setDraft(null)} createTask={saveEntry} journalText={journalText}
      linked={transfers.find(row => row.recordId === draft.entry?.id && activeTransfer(row))}
      transfer={pluJournalReady(draft.entity) ? id => { setDraft(null); setTransferIds([id]) } : undefined}
      save={async values => {
        const saved = await saveEntry(draft.entity, values, draft.entry)
        if (!draft.entry && draft.entity.id !== entity.id) {
          const target = draft.entity.definition.views[0]
          selectEntity(draft.entity.id)
          setViewIds(current => ({ ...current, [draft.entity.id]: target.id }))
          showSaved(saved, draft.entity, target, '')
        } else showSaved(saved, entity, view, search)
        setDraft(null)
      }}
      duplicate={values => { create(draft.entity, values); setDuplicateKey(count => count + 1) }}
      remove={async option => {
        const entry = draft.entry
        if (!entry) return
        const query = '?version=' + entry.version + (option ? '&mode=' + option.mode + '&expected=' + option.expected
          + (option.replacementId ? '&replacementId=' + option.replacementId : '') : '')
        const result = await request<DeleteResult | undefined>('/entities/' + draft.entity.id + '/records/' + entry.id + query, 'DELETE')
        const deleted = new Set(result?.deleted ?? [entry.id])
        const updated = new Map(result?.updated.map(item => [item.id, item] as const))
        setWorkspace(current => current && ({ ...current, records: current.records
          .filter(item => !deleted.has(item.id)).map(item => updated.get(item.id) ?? item) }))
        setDraft(null)
        setNotice(deleted.size > 1 ? 'Видалено записів: ' + deleted.size : 'Запис видалено')
      }} />}
    {transferIds && <PluTransferDialog workspace={workspace} transfers={transfers} recordIds={transferIds}
      close={done => { setTransferIds(null); if (done) setPicked(null) }}
      refresh={() => void refreshTransfers()} />}
    {settings && <PreferencesDialog preferences={workspace.preferences} previewAppearance={setAppearancePreview} close={() => {
      setAppearancePreview(null)
      setSettings(false)
    }}
      saveClock={async use12HourClock => {
        const saved = await request<Preferences>('/preferences/clock', 'PUT', { use12HourClock })
        setWorkspace(current => current && ({ ...current, preferences: saved }))
      }} save={async preferences => {
      const saved = await request<Preferences>('/preferences', 'PUT', preferences)
      setWorkspace(current => current && ({ ...current, preferences: saved }))
      setAppearancePreview(null)
      setNotice('Налаштування збережено')
      setSettings(false)
    }} />}
    {notice && <div className="toast" role="status"><CircleCheck size={18} /> {notice}</div>}
  </div>
}
