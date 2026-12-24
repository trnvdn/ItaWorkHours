import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { ErrorNotice, Modal } from './components'
import { durationText, request } from './model'
import { pluPlaces, pluTime, pluZone, spanMinutes, transferStates } from './plu'
import { formatDateInput } from './timeInput'
import type { Workspace } from './model'
import type { PluDraft, PluTransfer } from './plu'

type PlanRow = { recordId: string; version: number; draft?: PluDraft | null; order?: string | null; period?: string | null; reason?: string | null }
type Plan = { userName: string; rows: PlanRow[] }

const path = '/ita/plu/transfers'
const post = <T,>(url: string, body: unknown) => request<T>(url, 'POST', body, undefined, { 'X-Ita-Settings': '1' })
const stopped = 'Перенесення зупинено раніше, до цього запису черга не дійшла.'

export function PluTransferDialog({ workspace, recordIds, close }: {
  workspace: Workspace; recordIds: string[]; close: (done: boolean) => void
}) {
  const [plan, setPlan] = useState<Plan | null>(null)
  const [place, setPlace] = useState<string>('Д')
  const [excluded, setExcluded] = useState<string[]>([])
  const [hideSkipped, setHideSkipped] = useState(false)
  const [results, setResults] = useState<PluTransfer[] | null>(null)
  const [current, setCurrent] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const [checking, setChecking] = useState(true)
  const [error, setError] = useState('')
  const stop = useRef(false)
  const format = workspace.preferences.durationFormat

  const [done, setDone] = useState(false)
  const zone = pluZone(workspace)

  function load() {
    post<Plan>(path + '/plan', { recordIds, place, timeZone: zone.source })
      .then(result => { setPlan(result); setResults(null) })
      .catch(issue => setError((issue as Error).message))
      .finally(() => setChecking(false))
  }
  function check() {
    setChecking(true)
    if (results) setExcluded([])
    setError('')
    load()
  }
  const loadFirst = useEffectEvent(load)
  useEffect(() => { loadFirst() }, [])

  const ready = plan?.rows.filter(row => row.draft && !row.reason) ?? []
  const chosen = ready.filter(row => !excluded.includes(row.recordId))
  const skipped = plan?.rows.filter(row => row.reason) ?? []
  const periodUnknown = [...new Set(chosen.filter(row => !row.period).map(row => row.draft!.code))]
  const firstOfTask = new Map(chosen.toReversed().map(row => [row.draft!.code, row.recordId]))
  const repeated = chosen.filter(row => firstOfTask.get(row.draft!.code) !== row.recordId)
  const shown = results?.filter(row => !hideSkipped || row.state !== 'skipped')
  const count = (...states: PluTransfer['state'][]) => results?.filter(row => states.includes(row.state)).length ?? 0

  async function run() {
    if (!plan) return
    const sent: PluTransfer[] = []
    stop.current = false
    setStopping(false)
    setDone(true)
    setError('')
    for (const row of chosen) {
      if (stop.current) break
      setCurrent(row.recordId)
      const draft = { ...row.draft!, place }
      try { sent.push(await post<PluTransfer>(path, { recordId: row.recordId, version: row.version, draft, userName: plan.userName, timeZone: zone.source })) }
      catch (issue) { sent.push({ recordId: row.recordId, state: 'unknown', draft, message: (issue as Error).message }) }
      setResults([...sent])
      // Після незрозумілого результату решту не надсилаємо: причина може бути спільною.
      if (sent.at(-1)!.state === 'unknown' || sent.at(-1)!.state === 'unverified') break
    }
    setResults([...sent, ...chosen.slice(sent.length).map(row => ({ recordId: row.recordId, state: 'notSent' as const, draft: row.draft, message: stopped })),
      ...skipped.map(row => ({ recordId: row.recordId, state: 'skipped' as const, draft: row.draft, message: row.reason }))])
    setCurrent(null)
  }

  const describe = (recordId: string) => {
    const entry = workspace.records.find(row => row.id === recordId)
    const start = pluTime(entry?.values.start, zone), end = pluTime(entry?.values.end, zone)
    return { date: start.slice(0, 10), from: start.slice(11), to: end.slice(11), text: String(entry?.values.text ?? '') || (entry ? 'Без опису' : 'Запис видалено'),
      code: String(workspace.records.find(row => row.id === entry?.values.task)?.values.code ?? '') }
  }

  // Коли пояси різні, поруч із київським часом видно й той, що в журналі.
  const journalTime = (recordId: string) => {
    const { start, end } = workspace.records.find(row => row.id === recordId)?.values ?? {}
    return typeof start === 'string' && typeof end === 'string' && pluTime(start, zone) !== start ? start.slice(11) + '–' + end.slice(11) : null
  }
  const shifted = recordIds.some(id => journalTime(id))

  return <Modal title={results ? 'Результат перенесення в ITA' : 'Перенесення в ITA'} close={() => { if (!current) close(done) }} wide>
    <div className="modal-body editor-stack">
      <ErrorNotice error={error} />
      {!plan && checking && <p className="muted" role="status">Перевіряю записи в журналі та PLU…</p>}
      {plan && !results && <>
        <p className="view-zone-hint">Нижче точний вміст рядків, які з’являться в PLU{plan.userName && ' користувача ' + plan.userName}. Тип роботи ITA візьме із задачі.
          Якщо замовлення задачі не пройде перевірку, ITA створить рядок із замовленням 8-МЗ. Виправити чи видалити рядок можна лише в ITA.</p>
        {shifted && <p className="view-zone-hint">Час показано київський, як у PLU. Його переведено з часового поясу журналу: {zone.source}.</p>}
        <div className="plu-summary" role="status">
          <span>Буде перенесено: <strong>{chosen.length}</strong>, {durationText(spanMinutes(chosen.map(row => row.draft!)), format)}</span>
          <span>Пропущено: <strong>{skipped.length}</strong></span>
          <label className="plu-place">Місце виконання <select value={place} disabled={!!current} onChange={event => setPlace(event.target.value)}>
            {Object.entries(pluPlaces).map(([id, name]) => <option key={id} value={id}>{id} · {name}</option>)}</select></label>
          {skipped.length > 0 && <HideSkipped count={skipped.length} hidden={hideSkipped} change={setHideSkipped} />}
        </div>
        {periodUnknown.length > 0 && <p className="palette-warning">Строки задач не вдалося перевірити: {periodUnknown.join(', ')}. Якщо дата запису поза ними, рядок отримає замовлення 8-МЗ.</p>}
        {!current && repeated.length > 0 && <div className="plu-buttons"><button className="button ghost small" type="button"
          title="Прив’язки до проєкту й бюджету звідси не видно. Один рядок на задачу покаже, чи ITA приймає за нею час."
          onClick={() => setExcluded(list => [...list, ...repeated.map(row => row.recordId)])}>Залишити по одному на задачу</button></div>}
        {ready.length > 0 && <section className="plu-day"><h3>Буде перенесено</h3>
          {ready.map(({ recordId, draft, order, period }) => draft && <article className="plu-row" key={recordId}>
            <label className="plu-time plu-pick"><input type="checkbox" disabled={!!current} checked={!excluded.includes(recordId)}
              aria-label={'Перенести ' + formatDateInput(draft.date) + ' ' + draft.from + ' ' + draft.code}
              onChange={event => setExcluded(list => event.target.checked ? list.filter(id => id !== recordId) : [...list, recordId])} />
              <span>{formatDateInput(draft.date)}<br />{draft.from}–{draft.to}</span></label>
            <div className="plu-main"><strong>{draft.code}</strong> <span className="plu-text">{draft.text}</span>
              <p className="view-zone-hint">Замовлення задачі: {order}. Строки: {period ?? 'не перевірено'}.{journalTime(recordId) && ' У журналі ' + journalTime(recordId) + '.'}</p></div>
            {current === recordId ? <span className="pill amber">Надсилаю…</span> : <span />}<div />
          </article>)}</section>}
        {skipped.length > 0 && !hideSkipped && <section className="plu-day"><h3>Не буде перенесено</h3>
          {skipped.map(row => <Row key={row.recordId} {...describe(row.recordId)} message={row.reason} state="skipped">
            {journalTime(row.recordId) && <p className="view-zone-hint">У журналі {journalTime(row.recordId)}.</p>}</Row>)}</section>}
      </>}
      {results && shown && <>
        <div className="plu-summary" role="status">
          <span>Створено: <strong>{count('created', 'unverified')}</strong></span>
          <span>Не створено: <strong>{count('refused')}</strong></span>
          {count('notSent') > 0 && <span>Не надіслано: <strong>{count('notSent')}</strong></span>}
          {count('unknown') > 0 && <span>Результат невідомий: <strong>{count('unknown')}</strong></span>}
          <span>Пропущено: <strong>{count('skipped')}</strong></span>
          {count('skipped') > 0 && <HideSkipped count={count('skipped')} hidden={hideSkipped} change={setHideSkipped} />}
        </div>
        <section className="plu-day">{shown.map(row => <Row key={row.recordId} {...row.draft ? { ...row.draft, code: String(row.draft.code) } : describe(row.recordId)} message={row.message} state={row.state}>
          {row.pluId != null && <p className="view-zone-hint">Рядок PLU №{row.pluId}. Звірте в ITA замовлення, виконавця й тип роботи. Якщо там 8-МЗ, причина — у вхідних миттєвих повідомленнях ITA.</p>}
          {row.state === 'unknown' && <p className="view-zone-hint">Перш ніж повторити, подивіться цей день в ITA. Якщо рядок там є, поставте запису «Передано в ITA».</p>}
        </Row>)}</section>
      </>}
    </div>
    <footer className="modal-footer">
      {current && chosen.length > 1 && <button className="button outline footer-tools" type="button" disabled={stopping}
        onClick={() => { stop.current = true; setStopping(true) }}>{stopping ? 'Зупиняю після поточного…' : 'Зупинити після поточного'}</button>}
      <button className="button outline" type="button" disabled={!!current} onClick={() => close(done)}>{results ? 'Закрити' : 'Скасувати'}</button>
      {!current && <button className="button outline" type="button" disabled={checking} onClick={check}>
        <RefreshCw size={15} /> {checking ? 'Перевіряю…' : 'Перевірити знову'}</button>}
      {plan && !results && <button className="button primary" type="button" disabled={!!current || checking || !chosen.length} onClick={() => void run()}>
        {current ? 'Переношу…' : 'Перенести в ITA: ' + chosen.length}</button>}
    </footer>
  </Modal>
}

function HideSkipped({ count, hidden, change }: { count: number; hidden: boolean; change: (value: boolean) => void }) {
  return <label className="checkbox-label push-right"><input type="checkbox" checked={hidden} onChange={event => change(event.target.checked)} /> Сховати пропущені ({count})</label>
}

type Shown = { date: string; from: string; to: string; code: string; text: string }

function Row({ date, from, to, code, text, message, state, children }: Shown & {
  message?: string | null; state: PluTransfer['state']; children?: React.ReactNode
}) {
  const { label, tone } = transferStates[state]
  return <article className="plu-row">
    <div className="plu-time">{date ? formatDateInput(date) : '—'}<br />{from || '—'}–{to || '—'}</div>
    <div className="plu-main">{code && <strong>{code} </strong>}<span className="plu-text">{text}</span>
      {message && <p className="plu-reason">{message}</p>}{children}</div>
    <span className={'pill ' + tone}>{label}</span><div />
  </article>
}
