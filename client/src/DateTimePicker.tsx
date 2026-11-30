import { useState } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { localNow } from './model'

const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд']
const twoDigits = (value: number) => String(value).padStart(2, '0')
const monthNames = Array.from({ length: 12 }, (_, index) =>
  Temporal.PlainDate.from({ year: 2000, month: index + 1, day: 1 }).toLocaleString('uk-UA', { month: 'long' }))
const minuteChoices = Array.from({ length: 60 }, (_, index) => index)

function ClockField({ label, text, valid, choices, select, change }: {
  label: string; text: string; valid: boolean; choices?: number[]; select: () => void; change: (value: string) => void
}) {
  return <div className="picker-clock-field">
    <label>{label}<input value={text} inputMode="numeric" maxLength={2} aria-invalid={!valid}
      onFocus={event => { select(); event.target.select() }}
      onChange={event => { if (/^\d{0,2}$/.test(event.target.value)) change(event.target.value) }} /></label>
    {choices && <div className="picker-clock-dropdown">
      <ChevronDown size={15} aria-hidden="true" />
      <select aria-label={label + ' зі списку'} value={valid ? Number(text) : ''}
        onChange={event => change(twoDigits(Number(event.target.value)))}>
        <option value="" disabled>—</option>
        {choices.map(choice => <option key={choice} value={choice}>{twoDigits(choice)}</option>)}
      </select>
    </div>}
  </div>
}

export function DateTimePicker({ value, withTime, use12HourClock, apply, close }: {
  value: string | null; withTime: boolean; use12HourClock: boolean; apply: (value: string) => void; close: () => void
}) {
  const [initial] = useState(() => localNow())
  const [day, setDay] = useState(() => Temporal.PlainDate.from((value ?? initial).slice(0, 10)))
  const [month, setMonth] = useState(() => day.with({ day: 1 }))
  const time = value?.includes('T') ? value : initial
  const initialHour = Number(time.slice(11, 13))
  const [hourText, setHourText] = useState(() => twoDigits(use12HourClock ? initialHour % 12 || 12 : initialHour))
  const [minuteText, setMinuteText] = useState(() => time.slice(14, 16))
  const [pm, setPm] = useState(initialHour >= 12)
  const [dial, setDial] = useState(() => sessionStorage.getItem('ita-time-picker-style') === 'dial')
  const [calendarOpen, setCalendarOpen] = useState(!dial)
  const [dialPart, setDialPart] = useState<'hour' | 'minute'>('hour')
  const [year, setYear] = useState<string | null>(null)
  const hour = Number(hourText)
  const minute = Number(minuteText)
  const validHour = !!hourText && (use12HourClock ? hour >= 1 && hour <= 12 : hour <= 23)
  const validMinute = !!minuteText && minute <= 59
  const validTime = validHour && validMinute
  const hourChoices = Array.from({ length: use12HourClock ? 12 : 24 }, (_, index) => use12HourClock ? index + 1 : index)
  const dialChoices = dialPart === 'hour' ? hourChoices : Array.from({ length: 12 }, (_, index) => index * 5)
  const dialValue = dialPart === 'hour' ? hour : minute
  const dialValid = dialPart === 'hour' ? validHour : validMinute
  const angle = (dialValue % (dialPart === 'hour' ? 12 : 60)) * (dialPart === 'hour' ? 30 : 6)
  const isInnerHour = (part: number) => dialPart === 'hour' && !use12HourClock && part >= 12

  function applySelection() {
    if (withTime && !validTime) return
    const hours = use12HourClock ? hour % 12 + (pm ? 12 : 0) : hour
    apply(day.toString() + (withTime ? 'T' + twoDigits(hours) + ':' + twoDigits(minute) : ''))
  }

  return <div className="date-time-picker" aria-label={withTime ? 'Вибір дати й часу' : 'Вибір дати'}
    role="group" onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    }}>
    {withTime && dial && <button type="button" className="button small outline picker-date-toggle"
      aria-expanded={calendarOpen} onClick={() => setCalendarOpen(!calendarOpen)}>
      {day.toLocaleString('uk-UA', { dateStyle: 'medium' })} <ChevronDown size={15} aria-hidden="true" />
    </button>}
    {(!withTime || !dial || calendarOpen) && <>
    <div className="picker-month">
      <button className="button icon ghost" type="button" aria-label="Попередній місяць"
        disabled={month.year === 1 && month.month === 1} onClick={() => setMonth(month.subtract({ months: 1 }))}>
        <ChevronLeft size={17} />
      </button>
      <select aria-label="Місяць" value={month.month} onChange={event => setMonth(month.with({ month: Number(event.target.value) }))}>
        {monthNames.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}
      </select>
      <input aria-label="Рік" inputMode="numeric" value={year ?? month.year} onChange={event => {
        const text = event.target.value
        if (!/^\d{0,4}$/.test(text)) return
        setYear(text)
        if (Number(text) >= 1) setMonth(month.with({ year: Number(text) }))
      }} onBlur={() => setYear(null)} />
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
          onClick={() => {
            setDay(date)
            if (!withTime) apply(date.toString())
            else if (dial) setCalendarOpen(false)
          }}>{date.day}</button>
      })}
    </div>
    </>}
    {withTime && <>
      <div className="picker-clock-modes" role="group" aria-label="Спосіб вибору часу">
        <button className="button small ghost" type="button" aria-pressed={!dial} onClick={() => {
          setDial(false)
          setCalendarOpen(true)
          sessionStorage.setItem('ita-time-picker-style', 'list')
        }}>Список</button>
        <button className="button small ghost" type="button" aria-pressed={dial} onClick={() => {
          setDial(true)
          setCalendarOpen(false)
          sessionStorage.setItem('ita-time-picker-style', 'dial')
        }}>Циферблат</button>
      </div>
      <div className={'picker-clock' + (dial ? ' picker-clock-large' : '')} onKeyDown={event => {
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
          event.preventDefault()
          event.stopPropagation()
          applySelection()
        }
      }}>
        <ClockField label="Години" text={hourText} valid={validHour} choices={dial ? undefined : hourChoices}
          select={() => setDialPart('hour')} change={setHourText} />
        <ClockField label="Хвилини" text={minuteText} valid={validMinute} choices={dial ? undefined : minuteChoices}
          select={() => setDialPart('minute')} change={setMinuteText} />
        {use12HourClock && <label>Період<select value={pm ? 'PM' : 'AM'} onChange={event => setPm(event.target.value === 'PM')}>
          <option>AM</option><option>PM</option>
        </select></label>}
      </div>
      {dial && !calendarOpen && <>
        <div className="picker-clock-modes" role="group" aria-label="Частина часу на циферблаті">
          <button className="button small ghost" type="button" aria-pressed={dialPart === 'hour'}
            onClick={() => setDialPart('hour')}>Години</button>
          <button className="button small ghost" type="button" aria-pressed={dialPart === 'minute'}
            onClick={() => setDialPart('minute')}>Хвилини</button>
        </div>
        <div className="picker-dial" role="group" aria-label={dialPart === 'hour' ? 'Циферблат годин' : 'Циферблат хвилин'}>
          {dialValid && <span aria-hidden="true" className="picker-dial-hand"
            style={{ height: isInnerHour(dialValue) ? '24%' : '40%', transform: 'rotate(' + angle + 'deg)' }} />}
          <span aria-hidden="true" className="picker-dial-center" />
          {dialChoices.map(choice => {
            const radians = choice * (dialPart === 'hour' ? Math.PI / 6 : Math.PI / 30)
            const radius = isInnerHour(choice) ? 24 : 40
            return <button type="button" className="picker-dial-number" key={choice}
              style={{ left: (50 + Math.sin(radians) * radius) + '%', top: (50 - Math.cos(radians) * radius) + '%' }}
              aria-pressed={dialValid && choice === dialValue} onClick={() => {
                if (dialPart === 'hour') { setHourText(twoDigits(choice)); setDialPart('minute') }
                else setMinuteText(twoDigits(choice))
              }}>{twoDigits(choice)}</button>
          })}
        </div>
      </>}
    </>}
    <div className="picker-actions">
      <button type="button" className="button small outline" onClick={() => {
        const today = Temporal.PlainDate.from(initial.slice(0, 10))
        if (!withTime) apply(today.toString())
        else { setDay(today); setMonth(today.with({ day: 1 })) }
      }}>Сьогодні</button>
      <button type="button" className="button small ghost" onClick={close}>Скасувати</button>
      <button type="button" className="button small primary" disabled={withTime && !validTime}
        onClick={applySelection}>Застосувати</button>
    </div>
  </div>
}
