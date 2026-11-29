import { useState } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { localNow } from './model'

const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд']
const twoDigits = (value: number) => String(value).padStart(2, '0')

export function DateTimePicker({ value, withTime, use12HourClock, apply, close }: {
  value: string | null; withTime: boolean; use12HourClock: boolean; apply: (value: string) => void; close: () => void
}) {
  const [initial] = useState(() => localNow())
  const [day, setDay] = useState(() => Temporal.PlainDate.from((value ?? initial).slice(0, 10)))
  const [month, setMonth] = useState(() => day.with({ day: 1 }))
  const [hours, setHours] = useState(() => Number((value?.includes('T') ? value : initial).slice(11, 13)))
  const [minutes, setMinutes] = useState(() => Number((value?.includes('T') ? value : initial).slice(14, 16)))
  const monthLabel = month.toLocaleString('uk-UA', { month: 'long', year: 'numeric' })
  const hourChoices = Array.from({ length: use12HourClock ? 12 : 24 }, (_, index) => index)

  return <div className="date-time-picker" aria-label={withTime ? 'Вибір дати й часу' : 'Вибір дати'}
    role="group" onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    }}>
    <div className="picker-month">
      <button className="button icon ghost" type="button" aria-label="Попередній місяць"
        disabled={month.year === 1 && month.month === 1} onClick={() => setMonth(month.subtract({ months: 1 }))}>
        <ChevronLeft size={17} />
      </button>
      <strong aria-live="polite">{monthLabel}</strong>
      <button className="button icon ghost" type="button" aria-label="Наступний місяць"
        disabled={month.year === 9999 && month.month === 12} onClick={() => setMonth(month.add({ months: 1 }))}>
        <ChevronRight size={17} />
      </button>
    </div>
    <div className="picker-calendar">
      {weekdays.map(label => <span className="picker-weekday" key={label}>{label}</span>)}
      {Array.from({ length: month.daysInMonth }, (_, index) => {
        const date = month.with({ day: index + 1 })
        return <button type="button" key={date.toString()} className="button small ghost picker-day"
          style={index === 0 ? { gridColumnStart: month.dayOfWeek } : undefined}
          aria-label={date.toLocaleString('uk-UA', { dateStyle: 'long' })} aria-pressed={date.equals(day)}
          onClick={() => setDay(date)}>{date.day}</button>
      })}
    </div>
    {withTime && <div className="picker-clock">
      <label>Години<select value={use12HourClock ? hours % 12 : hours} onChange={event => {
        const chosen = Number(event.target.value)
        setHours(use12HourClock ? Math.floor(hours / 12) * 12 + chosen : chosen)
      }}>
        {hourChoices.map(hour => <option key={hour} value={hour}>{twoDigits(use12HourClock && hour === 0 ? 12 : hour)}</option>)}
      </select></label>
      <label>Хвилини<select value={minutes} onChange={event => setMinutes(Number(event.target.value))}>
        {Array.from({ length: 60 }, (_, minute) => <option key={minute} value={minute}>{twoDigits(minute)}</option>)}
      </select></label>
      {use12HourClock && <label>Період<select value={hours < 12 ? 'AM' : 'PM'}
        onChange={event => setHours(hours % 12 + (event.target.value === 'PM' ? 12 : 0))}>
        <option>AM</option><option>PM</option>
      </select></label>}
    </div>}
    <div className="picker-actions">
      <button type="button" className="button small ghost" onClick={close}>Скасувати</button>
      <button type="button" className="button small primary" onClick={() =>
        apply(day.toString() + (withTime ? 'T' + twoDigits(hours) + ':' + twoDigits(minutes) : ''))}>Застосувати</button>
    </div>
  </div>
}
