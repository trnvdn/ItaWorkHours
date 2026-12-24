import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Check, RefreshCw } from 'lucide-react'
import { ErrorNotice, Modal } from './components'
import { durationText, entryTitle, newId, request } from './model'
import { activeTransfer, pluPlaces, spanMinutes, transferStates } from './plu'
import { formatDateInput } from './timeInput'
import type { Workspace } from './model'
import type { PluDraft, PluEntry, PluTransfer } from './plu'

type PlanRow = { recordId: string; version: number; draft?: PluDraft | null; order?: string | null; period?: string | null; reason?: string | null }
type Plan = { userName: string; rows: PlanRow[] }

const path = '/ita/plu/transfers'
const post = <T,>(url: string, body: unknown = {}) => request<T>(url, 'POST', body, undefined, { 'X-Ita-Settings': '1' })
const stopped = 'Перенесення зупинено раніше, до цього запису черга не дійшла.'

export function PluTransferDialog({ workspace, transfers, recordIds, close, refresh }: {
  workspace: Workspace; transfers: PluTransfer[]; recordIds: string[]; close: (done: boolean) => void; refresh: () => void
}) {
  const [plan, setPlan] = useState<Plan | null>(null)
  const [place, setPlace] = useState<string>('Д')
  const [excluded, setExcluded] = useState<string[]>([])
  const [hideSkipped, setHideSkipped] = useState(false)
  const [results, setResults] = useState<PluTransfer[] | null>(null)
  const [current, setCurrent] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState('')
  const stop = useRef(false)
  const format = workspace.preferences.durationFormat

  const loadPlan = () => post<Plan>(path + '/plan', { recordIds, place })
  const loadFirst = useEffectEvent(loadPlan)
  useEffect(() => {
    let active = true
    loadFirst().then(result => { if (active) setPlan(result) }, issue => { if (active) setError((issue as Error).message) })
    return () => { active = false }
  }, [])

  const ready = plan?.rows.filter(row => row.draft && !row.reason) ?? []
  const chosen = ready.filter(row => !excluded.includes(row.recordId))
  const skipped = plan?.rows.filter(row => row.reason) ?? []
  // Доки користувач не звірив в ITA перший рядок, переносимо по одному.
  const trialDone = transfers.some(row => row.checkedAt)
  const onlyOne = !trialDone && chosen.length > 1
  const periodUnknown = [...new Set(chosen.filter(row => !row.period).map(row => row.draft!.code))]
  const checkedTasks = new Set(transfers.filter(row => row.checkedAt).map(row => row.draft?.code))
  const firstOfTask = new Map(chosen.toReversed().map(row => [row.draft!.code, row.recordId]))
  const repeated = chosen.filter(row => !checkedTasks.has(row.draft!.code) && firstOfTask.get(row.draft!.code) !== row.recordId)
  const latest = results?.map(row => transfers.find(item => item.id === row.id) ?? row)
  const shown = latest?.filter(row => !hideSkipped || row.state !== 'skipped')
  const count = (...states: PluTransfer['state'][]) => latest?.filter(row => states.includes(row.state)).length ?? 0

  async function run() {
    if (!plan) return
    const batchId = newId()
    const done: PluTransfer[] = []
    const add = (rows: PluTransfer[]) => { done.push(...rows); setResults([...done]) }
    setError('')
    setCurrent(chosen[0].recordId)
    let index = 0
    try {
      while (index < chosen.length && !stop.current) {
        const row = chosen[index]
        setCurrent(row.recordId)
        const result = await post<PluTransfer>(path, { batchId, recordId: row.recordId, version: row.version, draft: { ...row.draft, place }, userName: plan.userName })
        index++
        add([result])
        // Після незрозумілого результату решту не надсилаємо: причина може бути спільною.
        if (result.state === 'unknown' || result.state === 'unverified') break
      }
    } catch (issue) { setError((issue as Error).message + ' Результат цього запису дивіться в історії перенесень.') }
    try {
      const rest = chosen.slice(index)
      if (rest.length) add(await post<PluTransfer[]>(path + '/skipped', { batchId, stopped: true, rows: rest.map(row => ({ recordId: row.recordId, reason: stopped })) }))
      if (skipped.length) add(await post<PluTransfer[]>(path + '/skipped', { batchId, rows: skipped.map(row => ({ recordId: row.recordId, reason: row.reason })) }))
    } catch (issue) { setError((issue as Error).message) }
    setCurrent(null)
    refresh()
  }

  const [releasing, setReleasing] = useState(false)
  async function release(transfer: PluTransfer) {
    setReleasing(true)
    setError('')
    try {
      await post(path + '/' + transfer.id + '/resolve', { pluId: null })
      setPlan(await loadPlan())
      refresh()
    } catch (issue) { setError((issue as Error).message) }
    finally { setReleasing(false) }
  }

  const describe = (recordId: string) => {
    const entry = workspace.records.find(row => row.id === recordId)
    const start = String(entry?.values.start ?? ''), end = String(entry?.values.end ?? '')
    return { date: start.slice(0, 10), from: start.slice(11), to: end.slice(11), text: String(entry?.values.text ?? '') || (entry ? 'Без опису' : 'Запис видалено'),
      code: String(workspace.records.find(row => row.id === entry?.values.task)?.values.code ?? '') }
  }

  return <Modal title={results ? 'Результат перенесення в ITA' : 'Перенесення в ITA'} close={() => { if (!current) close(!!results) }} wide>
    <div className="modal-body editor-stack">
      <ErrorNotice error={error} />
      {!plan && !error && <p className="muted" role="status">Перевіряю записи в журналі та PLU…</p>}
      {plan && !results && <>
        <p className="view-zone-hint">Нижче точний вміст рядків, які з’являться в PLU{plan.userName && ' користувача ' + plan.userName}. Тип роботи ITA візьме із задачі.
          Якщо замовлення задачі не пройде перевірку, ITA створить рядок із замовленням 8-МЗ. Виправити чи видалити рядок можна лише в ITA.</p>
        <div className="plu-summary" role="status">
          <span>Буде перенесено: <strong>{chosen.length}</strong>, {durationText(spanMinutes(chosen.map(row => row.draft!)), format)}</span>
          <span>Пропущено: <strong>{skipped.length}</strong></span>
          <label className="plu-place">Місце виконання <select value={place} disabled={!!current} onChange={event => setPlace(event.target.value)}>
            {Object.entries(pluPlaces).map(([id, name]) => <option key={id} value={id}>{id} · {name}</option>)}</select></label>
          {skipped.length > 0 && <HideSkipped count={skipped.length} hidden={hideSkipped} change={setHideSkipped} />}
        </div>
        {periodUnknown.length > 0 && <p className="palette-warning">Строки задач не вдалося перевірити: {periodUnknown.join(', ')}. Якщо дата запису поза ними, рядок отримає замовлення 8-МЗ.</p>}
        {!onlyOne && !current && repeated.length > 0 && <div className="palette-warning">За {new Set(repeated.map(row => row.draft!.code)).size > 1 ? 'цими задачами' : 'цією задачею'} ще
          немає перевірених рядків: {[...new Set(repeated.map(row => row.draft!.code))].join(', ')}. Прив’язки до проєкту й бюджету звідси не видно, тож безпечніше спершу перенести по одному запису.
          <div className="plu-buttons"><button className="button outline small" type="button"
            onClick={() => setExcluded(list => [...list, ...repeated.map(row => row.recordId)])}>Залишити по одному на задачу</button></div></div>}
        {onlyOne && <p className="palette-warning">Перший запис перенесіть окремо: залиште позначеним один, звірте його в ITA й натисніть «Перевірено». Після цього можна переносити кілька разом.</p>}
        {ready.length > 0 && <section className="plu-day"><h3>Буде перенесено</h3>
          {ready.map(({ recordId, draft, order, period }) => draft && <article className="plu-row" key={recordId}>
            <label className="plu-time plu-pick"><input type="checkbox" disabled={!!current} checked={!excluded.includes(recordId)}
              aria-label={'Перенести ' + formatDateInput(draft.date) + ' ' + draft.from + ' ' + draft.code}
              onChange={event => setExcluded(list => event.target.checked ? list.filter(id => id !== recordId) : [...list, recordId])} />
              <span>{formatDateInput(draft.date)}<br />{draft.from}–{draft.to}</span></label>
            <div className="plu-main"><strong>{draft.code}</strong> <span className="plu-text">{draft.text}</span>
              <p className="view-zone-hint">Замовлення задачі: {order}. Строки: {period ?? 'не перевірено'}.</p></div>
            {current === recordId ? <span className="pill amber">Надсилаю…</span> : <span />}<div />
          </article>)}</section>}
        {skipped.length > 0 && !hideSkipped && <section className="plu-day"><h3>Не буде перенесено</h3>
          {skipped.map(row => {
            const linked = transfers.find(item => item.recordId === row.recordId && activeTransfer(item) && item.pluId != null)
            return <Row key={row.recordId} {...describe(row.recordId)} message={row.reason} state="skipped">
              {linked && <div className="plu-buttons"><button className="button outline small" type="button" disabled={!!current || releasing}
                onClick={() => void release(linked)}>{releasing ? 'Перевіряю в PLU…' : 'Рядок видалено в ITA, дозволити перенести знову'}</button></div>}
            </Row>
          })}</section>}
      </>}
      {latest && shown && <>
        <div className="plu-summary" role="status">
          <span>Створено: <strong>{count('created', 'unverified')}</strong></span>
          <span>Не створено: <strong>{count('refused')}</strong></span>
          {count('notSent') > 0 && <span>Не надіслано: <strong>{count('notSent')}</strong></span>}
          {count('unknown') > 0 && <span>Результат невідомий: <strong>{count('unknown')}</strong></span>}
          <span>Пропущено: <strong>{count('skipped')}</strong></span>
          {count('skipped') > 0 && <HideSkipped count={count('skipped')} hidden={hideSkipped} change={setHideSkipped} />}
        </div>
        <section className="plu-day">{shown.map(row => <TransferRow key={row.id} row={row} fallback={describe(row.recordId)} refresh={refresh} />)}</section>
      </>}
    </div>
    <footer className="modal-footer">
      {current && chosen.length > 1 && <button className="button outline footer-tools" type="button" disabled={stopping}
        onClick={() => { stop.current = true; setStopping(true) }}>{stopping ? 'Зупиняю після поточного…' : 'Зупинити після поточного'}</button>}
      <button className="button outline" type="button" disabled={!!current} onClick={() => close(!!results)}>{results ? 'Закрити' : 'Скасувати'}</button>
      {plan && !results && <button className="button primary" type="button" disabled={!!current || !chosen.length || onlyOne} onClick={() => void run()}>
        {current ? 'Переношу…' : 'Перенести в ITA: ' + chosen.length}</button>}
    </footer>
  </Modal>
}

export function PluHistory({ workspace, transfers, close, refresh }: { workspace: Workspace; transfers: PluTransfer[]; close: () => void; refresh: () => void }) {
  const [hideSkipped, setHideSkipped] = useState(false)
  const skipped = transfers.filter(row => row.state === 'skipped').length
  const shown = transfers.filter(row => !hideSkipped || row.state !== 'skipped')
  const batches = [...new Set(shown.map(row => row.batchId))].map(id => [id, shown.filter(row => row.batchId === id)] as const)
  return <Modal title="Історія перенесень" close={close} wide>
    <div className="modal-body editor-stack">
      {skipped > 0 && <div className="plu-summary"><HideSkipped count={skipped} hidden={hideSkipped} change={setHideSkipped} /></div>}
      {!batches.length && <p className="muted">Перенесень ще не було.</p>}
      {batches.map(([id, rows]) => <section className="plu-day" key={id}>
        <h3>{new Date(rows[0].createdAt).toLocaleString('uk-UA', { dateStyle: 'short', timeStyle: 'short' })}<span>Записів: {rows.length}</span></h3>
        {rows.map(row => {
          const entry = workspace.records.find(item => item.id === row.recordId)
          return <TransferRow key={row.id} row={row} refresh={refresh} fallback={{ date: String(entry?.values.start ?? '').slice(0, 10),
            from: String(entry?.values.start ?? '').slice(11), to: String(entry?.values.end ?? '').slice(11), code: '',
            text: entry ? entryTitle(entry, workspace) : 'Запис видалено' }} />
        })}
      </section>)}
    </div>
    <footer className="modal-footer"><button className="button outline" type="button" onClick={close}>Закрити</button></footer>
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

function TransferRow({ row, fallback, refresh }: { row: PluTransfer; fallback: Shown; refresh: () => void }) {
  const [candidates, setCandidates] = useState<PluEntry[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const shown = row.draft ? { ...row.draft, code: String(row.draft.code) } : fallback
  const linked = activeTransfer(row) && row.pluId != null

  async function act(action: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try { await action(); refresh() }
    catch (issue) { setError((issue as Error).message) }
    finally { setBusy(false) }
  }
  const resolve = (pluId: number | null) => act(async () => { await post(path + '/' + row.id + '/resolve', { pluId }); setCandidates(null) })

  return <Row {...shown} message={row.message} state={row.state}>
    {linked && <p className="view-zone-hint">Рядок PLU №{row.pluId}. {row.checkedAt ? 'Перевірено вами в ITA.' : 'Звірте в ITA замовлення, виконавця й тип роботи. Якщо там 8-МЗ, причина — у вхідних миттєвих повідомленнях ITA.'}</p>}
    <ErrorNotice error={error} />
    {candidates && (candidates.length
      ? <p className="view-zone-hint">Схоже, рядок створено. Якщо це він, прив’яжіть його:</p>
      : <p className="view-zone-hint">У PLU такого рядка не видно, але це ще не доказ. Перевірте в самій ITA, перш ніж дозволяти повторне перенесення.</p>)}
    {(activeTransfer(row) && row.state !== 'sending') && <div className="plu-buttons">
      {candidates?.map(entry => <button className="button outline small" type="button" disabled={busy} key={entry.id} onClick={() => void resolve(entry.id)}>
        Прив’язати №{entry.id}</button>)}
      {linked && !row.checkedAt && <button className="button outline small" type="button" disabled={busy}
        onClick={() => void act(() => post(path + '/' + row.id + '/check'))}><Check size={14} /> Перевірено</button>}
      <button className="button ghost small" type="button" disabled={busy} onClick={() => void act(async () => {
        const result = await post<{ candidates: PluEntry[] }>(path + '/' + row.id + '/refresh')
        setCandidates(row.state === 'unknown' ? result.candidates : null)
      })}><RefreshCw size={14} /> {row.state === 'unknown' ? 'Пошукати в PLU' : 'Звірити знову'}</button>
      {(candidates || linked) && <button className="button ghost small" type="button" disabled={busy} onClick={() => void resolve(null)}>
        {linked ? 'Рядок видалено в ITA' : 'В ITA рядка немає'}</button>}
    </div>}
  </Row>
}
