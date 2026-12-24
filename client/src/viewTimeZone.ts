import { Temporal } from '@js-temporal/polyfill'

export type ViewTimeZone = { source: string; target: string }

const commonZones = {
  'Europe/Prague': 'Прага',
  'Europe/Kyiv': 'Київ',
  UTC: 'Всесвітній час',
  'Europe/London': 'Лондон',
  'America/New_York': 'Нью-Йорк',
}
const zoneIds = new Set([
  ...Object.keys(commonZones),
  ...(Intl.supportedValuesOf?.('timeZone') ?? []).filter(id => id !== 'Europe/Kiev').sort(),
])

export const zoneName = (id: string) => commonZones[id as keyof typeof commonZones] ?? id.split('/').at(-1)!.replaceAll('_', ' ')

export function timeZoneOptions(selected: string) {
  const ids = zoneIds.has(selected) || !selected ? zoneIds : [...zoneIds, selected]
  return Array.from(ids, id => {
    const name = commonZones[id as keyof typeof commonZones]
    return { id, name: name ? name + ' · ' + id : id.replaceAll('_', ' ') }
  })
}

export function convertViewTime(value: string, { source, target }: ViewTimeZone) {
  try {
    const local = Temporal.PlainDateTime.from(value)
    const origin = local.toZonedDateTime(source, { disambiguation: 'earlier' })
    if (!origin.toPlainDateTime().equals(local)) return null
    const converted = origin.withTimeZone(target).toPlainDateTime()
    return converted.year >= 1 && converted.year <= 9999 ? converted.toString({ smallestUnit: 'minute' }) : null
  } catch (error) {
    if (error instanceof RangeError) return null
    throw error
  }
}
