import { useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Plus, X } from 'lucide-react'
import { bindingLabel, captureBinding, resolveBindings, shortcutActions, shortcutIds } from './shortcuts'
import type { ShortcutAction, ShortcutBindings } from './shortcuts'

export function ShortcutEditor({ bindings, change }: {
  bindings: ShortcutBindings | null | undefined; change: (value: ShortcutBindings | null) => void
}) {
  const current = resolveBindings(bindings)
  const [capture, setCapture] = useState<{ action: ShortcutAction; index: number } | null>(null)
  const [error, setError] = useState('')

  function begin(action: ShortcutAction, index: number) {
    setCapture({ action, index })
    setError('')
  }

  function finish() {
    setCapture(null)
    setError('')
  }

  function onKey(event: ReactKeyboardEvent<HTMLButtonElement>, action: ShortcutAction, index: number) {
    if (capture?.action !== action || capture.index !== index) return
    if (event.code === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) { finish(); return }
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat) return
    const binding = captureBinding(event.nativeEvent)
    if (!binding) return
    const owner = shortcutIds.find(id => current[id].some((key, position) =>
      key === binding && (id !== action || position !== index)))
    if (owner) {
      setError(`Комбінацію ${bindingLabel(binding)} вже призначено для дії «${shortcutActions[owner].label}».`)
      return
    }
    const next = [...current[action]]
    next[index] = binding
    change({ ...current, [action]: next })
    finish()
  }

  return <section className="shortcut-editor" aria-label="Комбінації клавіш">
    <div className="section-heading">
      <p className="muted">Натисни комбінацію, щоб замінити її. Клавіші визначаються за їхнім розташуванням. Tab і Shift + Tab змінюють рядок лише тоді, коли фокус на рядку таблиці, а на останньому (першому) рядку виходять із таблиці. Якщо вони заважають, прибери їх тут або вимкни скорочення.</p>
      <button type="button" className="button outline small" onClick={() => { change(null); finish() }}>Відновити стандартні</button>
    </div>
    {capture && <p role="status">Натисни нову комбінацію. Tab і Shift + Tab скасовують введення. У звичайній вкладці браузера Ctrl + Tab перемикає вкладки браузера й не доходить до застосунку, тому його можна ввести лише у вікні застосунку для Windows.</p>}
    {error && <p className="error-notice" role="alert">{error}</p>}
    {shortcutIds.map(action => <div className="shortcut-row" key={action}>
      <strong>{shortcutActions[action].label}</strong>
      {action === 'copyField' && <p className="muted">Поле вибирається в схемі сутності. Працює, коли фокус на рядку таблиці й немає виділеного тексту.</p>}
      <div className="shortcut-bindings">
        {current[action].map((key, index) => <span className="shortcut-binding" key={index}>
          <button type="button" className="button outline small"
            aria-label={shortcutActions[action].label + ' · змінити ' + bindingLabel(key)}
            onClick={() => begin(action, index)} onBlur={finish} onKeyDown={event => onKey(event, action, index)}>
            {capture?.action === action && capture.index === index ? 'Натисни клавіші…' : bindingLabel(key)}
          </button>
          <button type="button" className="button icon ghost small"
            aria-label={shortcutActions[action].label + ' · видалити ' + bindingLabel(key)}
            onClick={() => change({ ...current, [action]: current[action].filter((_, position) => position !== index) })}><X size={14} /></button>
        </span>)}
        {!current[action].length && <span className="muted">Не призначено</span>}
        {current[action].length < 4 && <button type="button" className="button icon ghost small"
          aria-label={shortcutActions[action].label + ' · додати комбінацію'}
          onClick={() => begin(action, current[action].length)} onBlur={finish}
          onKeyDown={event => onKey(event, action, current[action].length)}><Plus size={16} /></button>}
      </div>
    </div>)}
  </section>
}
