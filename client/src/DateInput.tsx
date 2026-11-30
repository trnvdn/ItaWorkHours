import { useId, useLayoutEffect, useRef, useState } from 'react'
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
  const popup = useRef<HTMLDivElement>(null)
  const shown = formatDateInput(value, use12HourClock)
  const formatted = parseDateInput(shown, withTime, use12HourClock)
  const format = withTime ? 'ДД.ММ.РРРР ГГ:ХХ' + (use12HourClock ? ' AM/PM' : '') : 'ДД.ММ.РРРР'
  useLayoutEffect(() => {
    const panel = popup.current
    const anchor = toggle.current
    const content = panel?.firstElementChild
    if (!open || !panel || !anchor || !content) return
    const reposition = () => {
      const gap = 8
      const bounds = anchor.getBoundingClientRect()
      const below = window.innerHeight - bounds.bottom - gap * 2
      const above = bounds.top - gap * 2
      const height = Math.min(content.getBoundingClientRect().height, window.innerHeight - gap * 2)
      const left = Math.min(bounds.right - panel.offsetWidth, window.innerWidth - panel.offsetWidth - gap)
      const preferredTop = height > below && above > below ? bounds.top - gap - height : bounds.bottom + gap
      panel.style.left = Math.max(gap, left) + 'px'
      panel.style.top = Math.max(gap, Math.min(preferredTop, window.innerHeight - height - gap)) + 'px'
    }
    const repositionOnScroll = (event: Event) => {
      if (!(event.target instanceof Node && panel.contains(event.target))) reposition()
    }
    const sync = (event: ToggleEvent) => { if (event.newState === 'closed') setOpen(false) }
    panel.addEventListener('toggle', sync)
    panel.showPopover()
    reposition()
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', repositionOnScroll, true)
    const resize = new ResizeObserver(reposition)
    resize.observe(content)
    return () => {
      panel.removeEventListener('toggle', sync)
      if (panel.matches(':popover-open')) panel.hidePopover()
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', repositionOnScroll, true)
      resize.disconnect()
    }
  }, [open])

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
    {open && <div id={pickerId} ref={popup} popover="auto" className="date-picker-popup">
      <DateTimePicker value={formatted ?? parseDateInput(shown.slice(0, 10), false)}
      withTime={withTime} use12HourClock={use12HourClock}
      close={closePicker} apply={selected => { change(selected); closePicker() }} /></div>}
  </div>
}
