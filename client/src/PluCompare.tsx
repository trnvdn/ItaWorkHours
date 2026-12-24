import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Copy, Pencil, RefreshCw } from 'lucide-react'
import { copyText } from './clipboard'
import { PluHistory, PluTransferDialog } from './PluTransfer'
import { ErrorNotice, Modal, ValueInput } from './components'
import { durationText, request, today } from './model'
import { comparePlu, pluStatuses, spanMinutes } from './plu'
import { formatDateInput } from './timeInput'
import type { Entry, Workspace } from './model'
import type { JournalText, PluExtra, PluJournal, PluRow, PluTransfer } from './plu'

function weekStart(date: string) {
  const day = new Date(date + 'T00:00:00Z')
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7)
  return day.toISOString().slice(0, 10)
}

export function PluCompare({ workspace, transfers, refresh, close, edit, journalText }: {
  workspace: Workspace; transfers: PluTransfer[]; refresh: () => void; close: () => void; edit: (entry: Entry) => void; journalText: JournalText
}) {
  const [period, setPeriod] = useState(() => ({ from: weekStart(today()), to: today() }))
  const [loaded, setLoaded] = useState<{ from: string; to: string; journal: PluJournal } | null>(null)
  const [onlyIssues, setOnlyIssues] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [transferring, setTransferring] = useState<string[] | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const active = useRef<AbortController | null>(null)
  const format = workspace.preferences.durationFormat

  function read() {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    request<PluJournal>('/ita/plu/journal?from=' + period.from + '&to=' + period.to, 'GET', undefined, controller.signal)
      .then(journal => { if (!controller.signal.aborted) setLoaded({ ...period, journal }) })
      .catch(issue => {
        // Старі рядки не лишаємо: вони могли б здатися відповіддю на новий запит.
        if (!controller.signal.aborted) { setLoaded(null); setError((issue as Error).message) }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
  }
  function reload() {
    if (!period.from || !period.to || period.to < period.from) { setError('Вкажіть початок і кінець періоду.'); return }
    setLoading(true)
    setError('')
    read()
  }
  const readFirst = useEffectEvent(read)
  useEffect(() => { readFirst(); return () => active.current?.abort() }, [])

  const comparison = loaded && comparePlu(workspace, loaded.journal.entries, loaded.from, loaded.to, transfers)
  const count = (value: PluRow['status']) => comparison?.rows.filter(row => row.status === value).length ?? 0
  const dates = [...new Set([...comparison?.rows.map(row => row.date) ?? [], ...comparison?.extras.map(row => row.plu.date) ?? [],
    ...loaded?.journal.days.map(day => day.date) ?? []])].sort().reverse()

  async function copy({ values }: Entry) {
    const prepared = journalText(values.text, values.task)
    setStatus(await copyText(prepared.then(result => result.text)) ? 'Опис скопійовано' : 'Не вдалося скопіювати')
    setError((await prepared).warning ?? '')
  }

  const selectable = comparison?.rows.filter(row => !onlyIssues || row.status !== 'match').map(row => row.entry.id) ?? []
  const chosen = selected.filter(id => selectable.includes(id))

  return <><Modal title="Порівняння з PLU" close={close} wide>
    <div className="modal-body editor-stack">
      <form className="plu-period" onSubmit={event => { event.preventDefault(); reload() }}>
        {([['from', 'З'], ['to', 'По']] as const).map(([key, name]) => <div className="field-label" key={key}><span>{name}</span>
          <ValueInput field={{ id: key, name: 'Період: ' + name.toLowerCase(), type: 'date' }} value={period[key]} workspace={workspace}
            onChange={value => setPeriod(current => ({ ...current, [key]: String(value ?? '') }))} /></div>)}
        <button className="button outline" type="submit" disabled={loading}><RefreshCw size={15} /> {loading ? 'Завантаження…' : 'Оновити'}</button>
      </form>
      <ErrorNotice error={error} />
      {loading && !loaded && <p className="muted" role="status">Читаю журнал PLU…</p>}
      {loaded && comparison && <>
        <p className="view-zone-hint">{loaded.journal.userName && loaded.journal.userName + '. '}
          Тип роботи ITA не повертає, тому він не порівнюється. Рядки, у яких тип «Ж» або зовсім не заповнений, ITA не показує.</p>
        {!loaded.journal.entries.length && <p className="palette-warning">ITA не повернула жодного рядка за цей період. Якщо записи в PLU є,
          перевірте, чи прив’язано ваш обліковий запис ITA до виконавця.</p>}
        {loaded.journal.skipped > 0 && <p className="palette-warning">Рядків із незрозумілою датою або часом: {loaded.journal.skipped}. У порівнянні їх немає.</p>}
        {loaded.journal.daysError && <p className="palette-warning">Дані СКД неповні: {loaded.journal.daysError}</p>}
        {!loaded.journal.daysError && !loaded.journal.days.length && <p className="view-zone-hint">ITA не повернула даних СКД за цей період.</p>}
        <div className="plu-summary" role="status">
          <span>Є в PLU: <strong>{count('match')}</strong></span>
          <span>Немає в PLU: <strong>{count('missing')}</strong></span>
          <span>Потребують уваги: <strong>{count('differs') + count('overlap') + count('blocked')}</strong></span>
          <span>Лише в PLU: <strong>{comparison.extras.length}</strong></span>
          <label className="checkbox-label push-right"><input type="checkbox" checked={onlyIssues} onChange={event => setOnlyIssues(event.target.checked)} />
            Лише відмінності</label>
        </div>
        {selectable.length > 0 && <label className="checkbox-label"><input type="checkbox" checked={chosen.length === selectable.length}
          onChange={event => setSelected(event.target.checked ? selectable : [])} /> Обрати всі показані: {selectable.length}</label>}
        {!dates.length && <p className="muted">За цей період записів немає.</p>}
        {dates.map(date => {
          const rows = comparison.rows.filter(row => row.date === date)
          const extras = comparison.extras.filter(row => row.plu.date === date)
          const shown = rows.filter(row => !onlyIssues || row.status !== 'match')
          if (onlyIssues && !shown.length && !extras.length) return null
          const day = loaded.journal.days.find(item => item.date === date)
          return <section className="plu-day" key={date}>
            <h3>{formatDateInput(date)}<span>
              Журнал: {durationText(spanMinutes(rows), format)} · PLU: {durationText(spanMinutes(loaded.journal.entries.filter(item => item.date === date)), format)}
              {day && ' · СКД: ' + day.from + (day.to ? '–' + day.to : ', день не завершено') + (day.total ? ', ' + day.total : '')}</span></h3>
            {shown.map(row => <LocalRow key={row.entry.id} row={row} edit={edit} copy={copy} selected={selected.includes(row.entry.id)}
              select={value => setSelected(list => value ? [...list, row.entry.id] : list.filter(id => id !== row.entry.id))} />)}
            {extras.map(row => <ExtraRow key={row.plu.id} row={row} />)}
          </section>
        })}
      </>}
      <span className="sr-only" role="status">{status}</span>
    </div>
    <footer className="modal-footer">
      <button className="button ghost footer-tools" type="button" onClick={() => setHistoryOpen(true)}>Історія перенесень</button>
      <button className="button outline" type="button" onClick={close}>Закрити</button>
      <button className="button primary" type="button" disabled={!chosen.length || loading} onClick={() => setTransferring(chosen)}>
        Перенести в ITA{chosen.length > 0 && ': ' + chosen.length}</button>
    </footer>
  </Modal>
  {historyOpen && <PluHistory workspace={workspace} transfers={transfers} refresh={refresh} close={() => setHistoryOpen(false)} />}
  {transferring && <PluTransferDialog workspace={workspace} transfers={transfers} recordIds={transferring} refresh={refresh}
    close={() => { setTransferring(null); setSelected([]); reload() }} />}
  </>
}

function LocalRow({ row, edit, copy, selected, select }: { selected: boolean; select: (value: boolean) => void; row: PluRow; edit: (entry: Entry) => void; copy: (entry: Entry) => Promise<void> }) {
  const { label, tone } = pluStatuses[row.status]
  return <article className="plu-row">
    <label className="plu-time plu-pick"><input type="checkbox" checked={selected} onChange={event => select(event.target.checked)}
      aria-label={'Обрати запис: ' + row.from + ' ' + row.code} /><span>{row.from || '—'}–{row.to || '—'}</span></label>
    <div className="plu-main"><strong>{row.code || 'Без коду'}</strong> <span className="plu-text">{row.text || 'Без опису'}</span>
      {row.plu && row.status === 'differs' && <p className="view-zone-hint">У PLU: {row.plu.from}–{row.plu.to}, {row.plu.code}, {row.plu.text || 'без опису'}</p>}
      {row.notes.map(note => <p className="view-zone-hint" key={note}>{note}</p>)}</div>
    <span className={'pill ' + tone}>{label}</span>
    <div className="plu-actions">
      {row.text.trim() && row.status !== 'match' && <button className="button icon ghost" type="button" title="Копіювати опис" aria-label={'Копіювати опис: ' + row.from + ' ' + row.code}
        onClick={() => void copy(row.entry)}><Copy size={15} /></button>}
      <button className="button icon ghost" type="button" title="Відкрити запис" aria-label={'Відкрити запис: ' + row.from + ' ' + row.code}
        onClick={() => edit(row.entry)}><Pencil size={15} /></button>
    </div>
  </article>
}

function ExtraRow({ row: { plu, note } }: { row: PluExtra }) {
  return <article className="plu-row">
    <div className="plu-time">{plu.from}–{plu.to}</div>
    <div className="plu-main"><strong>{plu.code || 'Без коду'}</strong> <span className="plu-text">{plu.text || 'Без опису'}</span>
      {note && <p className="view-zone-hint">{note}</p>}</div>
    <span className="pill purple">Лише в PLU</span><div className="plu-actions" />
  </article>
}
