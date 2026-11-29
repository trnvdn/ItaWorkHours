import { useId, useRef, useState } from 'react'
import { CalendarDays, Clock3 } from 'lucide-react'
import { formatDateInput, parseDateInput } from './timeInput'
import { localNow } from './model'
import { DateTimePicker } from './DateTimePicker'

export function DateInput({ label, value, withTime, use12HourClock, required, showNow, change }: {
  label: string; value: string; withTime: boolean; use12HourClock: boolean
  required?: boolean; showNow: boolean; change: (value: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  const pickerId = useId()
  const toggle = useRef<HTMLButtonElement>(null)
  const shown = formatDateInput(value, use12HourClock)
  const formatted = parseDateInput(shown, withTime, use12HourClock)
  const format = withTime ? 'ДД.ММ.РРРР ГГ:ХХ' + (use12HourClock ? ' AM/PM' : '') : 'ДД.ММ.РРРР'
  function closePicker() {
    setOpen(false)
    toggle.current?.focus()
  }
  return <div className="date-control">
    <div className="input-with-button">
      <input type="text" aria-label={label} placeholder={format} required={required} value={shown}
      ref={element => {
        element?.setCustomValidity(shown && !formatted ? 'Введіть дату у форматі ' + format + '.' : '')
      }}
      autoComplete="off" spellCheck={false} onChange={event => {
        const raw = event.target.value
        change(raw ? parseDateInput(raw, withTime, use12HourClock) ?? raw : null)
      }} />
      <button ref={toggle} className="button outline icon picker-toggle" type="button"
        aria-label={(withTime ? 'Вибрати дату й час: ' : 'Вибрати дату: ') + label}
        aria-expanded={open} aria-controls={open ? pickerId : undefined} onClick={() => setOpen(current => !current)}>
        {withTime ? <Clock3 size={17} /> : <CalendarDays size={17} />}
      </button>
      {showNow && withTime && <button className="button outline" type="button" onClick={() => {
        change(localNow())
        setOpen(false)
      }}>Зараз</button>}
    </div>
    {open && <div id={pickerId}><DateTimePicker value={formatted ?? parseDateInput(shown.slice(0, 10), false)}
      withTime={withTime} use12HourClock={use12HourClock}
      close={closePicker} apply={selected => { change(selected); closePicker() }} /></div>}
  </div>
}
