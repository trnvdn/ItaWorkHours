import type { Field, Values } from './model'

const dateFormat = /^(\d{4})-(\d{2})-(\d{2})$/
const dateTimeFormat = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/

export function wallTime(value: unknown) {
  if (typeof value !== 'string' || !dateTimeFormat.test(value) || value.startsWith('0000')) return null
  const timestamp = Date.parse(value + 'Z')
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 16) !== value) return null
  return timestamp
}

export function formatDateInput(value: string, use12HourClock = false) {
  const date = value.slice(0, 10).match(dateFormat)
  if (!date || (value.length !== 10 && !dateTimeFormat.test(value))) return value
  const day = date[3] + '.' + date[2] + '.' + date[1]
  if (value.length === 10) return day
  if (!use12HourClock) return day + ' ' + value.slice(11)
  const hours = Number(value.slice(11, 13))
  return day + ' ' + String(hours % 12 || 12).padStart(2, '0') + value.slice(13) + (hours < 12 ? ' AM' : ' PM')
}

export function parseDateInput(value: string, withTime: boolean, use12HourClock = false) {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})(?: (.+))?$/.exec(value)
  if (!match || (!withTime && match[4])) return null
  const [, day, month, year, time = ''] = match
  const date = year + '-' + month + '-' + day
  let clock = '00:00'
  if (withTime && use12HourClock) {
    const parts = /^(0?[1-9]|1[0-2]):(\d{2})\s+(AM|PM)$/i.exec(time)
    if (!parts) return null
    const hours = Number(parts[1]) % 12 + (parts[3].toUpperCase() === 'PM' ? 12 : 0)
    clock = String(hours).padStart(2, '0') + ':' + parts[2]
  } else if (withTime) {
    clock = time
  }
  const dateTime = date + 'T' + clock
  return wallTime(dateTime) === null ? null : withTime ? dateTime : date
}

export function parseDuration(value: string) {
  const text = value.trim().toLocaleLowerCase('uk')
  const clock = text.match(/^(\d+):([0-5]\d)$/)
  if (clock) return durationMinutes(Number(clock[1]), Number(clock[2]))
  const units = text.match(/^(?:(\d+)\s*(?:год(?:ина|ини|ин)?\.?|h)\s*)?(?:(\d+)\s*(?:хв(?:илина|илини|илин)?\.?|m))?$/)
  if (units && (units[1] !== undefined || units[2] !== undefined))
    return durationMinutes(Number(units[1] ?? 0), Number(units[2] ?? 0))
  return /^\d+$/.test(text) ? durationMinutes(0, Number(text)) : null
}

function durationMinutes(hours: number, minutes: number) {
  const total = hours * 60 + minutes
  return Number.isSafeInteger(total) && total < 5_260_000_000 ? total : null
}

export function applyDuration(field: Field, values: Values, minutes: number, preferredAnchor: string | null): Values {
  const start = field.startFieldId
  const end = field.endFieldId
  if (!start || !end) return values
  const anchor = preferredAnchor === start || preferredAnchor === end
    ? preferredAnchor
    : wallTime(values[start]) === null ? end : start
  const origin = wallTime(values[anchor])
  if (origin === null) return values
  const timestamp = origin + (anchor === start ? 1 : -1) * minutes * 60_000
  const date = new Date(timestamp)
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return values
  return { ...values, [anchor === start ? end : start]: date.toISOString().slice(0, 16) }
}
