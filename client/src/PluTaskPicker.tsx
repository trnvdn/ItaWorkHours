import { useEffect, useRef, useState } from 'react'
import { ListChecks, Search } from 'lucide-react'
import { ErrorNotice } from './components'
import { request } from './model'
import type { PluTask } from './plu'

/** Пошук серед активних задач користувача в ITA. Вибір лише повертає код, решту підтягує звичайний пошук за кодом. */
export function PluTaskPicker({ pick }: { pick: (code: string) => void }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [tasks, setTasks] = useState<PluTask[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])

  async function load(text: string) {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    setLoading(true)
    setError('')
    try {
      const found = await request<PluTask[]>('/ita/plu/tasks?q=' + encodeURIComponent(text.trim()), 'GET', undefined, controller.signal)
      if (!controller.signal.aborted) setTasks(found)
    } catch (issue) {
      if (!controller.signal.aborted) { setTasks(null); setError((issue as Error).message) }
    } finally { if (!controller.signal.aborted) setLoading(false) }
  }

  if (!open) return <button className="button ghost small task-picker-open" type="button" onClick={() => { setOpen(true); void load('') }}>
    <ListChecks size={15} /> Вибрати з моїх задач ITA</button>
  return <section className="task-picker" aria-label="Мої задачі в ITA">
    <div className="input-with-button">
      <input type="text" aria-label="Пошук у моїх задачах ITA" placeholder="Назва, об’єкт, замовлення або код" maxLength={200} value={query} autoFocus
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void load(query) } }} />
      <button className="button outline" type="button" disabled={loading} onClick={() => void load(query)}><Search size={15} /> {loading ? 'Пошук…' : 'Шукати'}</button>
    </div>
    <ErrorNotice error={error} />
    {tasks && <ul className="task-picker-list">{tasks.map(task => <li key={task.code}>
      <button type="button" onClick={() => { setOpen(false); pick(task.code) }}>
        <strong>{task.code}</strong> {task.title}<small>{[task.objectCode, task.orderCode].filter(Boolean).join(' · ')}</small></button></li>)}</ul>}
    {tasks && !tasks.length && <p className="muted" role="status">Збігів немає.</p>}
    <button className="button ghost small task-picker-open" type="button" onClick={() => setOpen(false)}>Згорнути</button>
  </section>
}
