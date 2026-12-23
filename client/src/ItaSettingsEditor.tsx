import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { ErrorNotice } from './components'
import { request } from './model'

type ItaStatus = { source: 'saved' | 'environment' | 'none'; canSave: boolean }

const path = '/ita/settings'
const headers = { 'X-Ita-Settings': '1' }
const sourceLabels = {
  saved: 'Облікові дані збережено в застосунку.',
  environment: 'Використовуються облікові дані з .env або змінних середовища.',
  none: 'Вхід до ITA ще не налаштовано.',
}

export function ItaSettingsEditor({ help }: { help: ReactNode }) {
  const [status, setStatus] = useState<ItaStatus>()
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    request<ItaStatus>(path, 'GET', undefined, controller.signal).then(setStatus).catch(issue => {
      if (!controller.signal.aborted) setError(issue.message)
    })
    return () => controller.abort()
  }, [])

  async function update(method: 'PUT' | 'DELETE', form?: HTMLFormElement) {
    if (busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const fields = form ? new FormData(form) : undefined
      const data = fields && { login: fields.get('login'), password: fields.get('password') }
      setStatus(await request<ItaStatus>(path, method, data, undefined, headers))
      form?.reset()
      setMessage(method === 'PUT' ? 'Облікові дані збережено.' : 'Збережені в застосунку облікові дані видалено.')
    } catch (issue) { setError((issue as Error).message) }
    finally { setBusy(false) }
  }

  return <section className="editor-stack">
    <div className="preference-row"><strong>Вхід до ITA</strong>{help}</div>
    <p className="view-zone-hint">Логін і пароль надсилаються на m2.it.ua (пошук задачі за кодом) і webclient.it-enterprise.com (журнал PLU, СКД і ваші задачі).</p>
    <p role="status">{status ? sourceLabels[status.source] : error ? '' : 'Завантаження налаштувань…'}</p>
    <ErrorNotice error={error} />
    {message && <div role="status">{message}</div>}
    {status?.canSave === false && <p>Збереження облікових даних у застосунку доступне у Windows.</p>}
    {status?.canSave && <form className="editor-stack" autoComplete="off" onSubmit={event => {
      event.preventDefault()
      void update('PUT', event.currentTarget)
    }}>
      <label>Логін ITA<input name="login" required maxLength={512} disabled={busy} /></label>
      <label>Пароль ITA<input name="password" type="password" required maxLength={2048} disabled={busy} /></label>
      <button className="button primary" type="submit" disabled={busy}>Зберегти облікові дані</button>
      {status.source === 'saved' && <button className="button outline" type="button" disabled={busy}
        onClick={() => void update('DELETE')}>Видалити збережені облікові дані</button>}
    </form>}
  </section>
}
