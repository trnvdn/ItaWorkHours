import { wallTime } from './timeInput'
import { convertViewTime } from './viewTimeZone'
import type { ViewTimeZone } from './viewTimeZone'
import type { Entity, Entry, Value, View, Workspace } from './model'

export type PluEntry = {
  id: number; date: string; from: string; to: string; code: number; text: string
  objectCode: string; orderCode: string; place: string
}
export type PluDay = { date: string; from: string; to?: string | null; total?: string | null }
export type PluJournal = { userName: string; entries: PluEntry[]; skipped: number; days: PluDay[]; daysError?: string | null }
export type PluTask = { code: string; title: string; objectCode: string; orderCode: string }

export type PluDraft = { date: string; from: string; to: string; code: number; text: string; place: string }
export type PluTransfer = {
  recordId: string; state: keyof typeof transferStates; draft?: PluDraft | null; pluId?: number | null; message?: string | null; kind?: PluRefusalKind | null
}

export const pluPlaces = { Д: 'робота вдома', К: 'відрядження', Г: 'готель', Я: 'інше' } as const
export type PluRefusalKind = keyof typeof refusalKinds
export const refusalKinds = {
  exists: { label: 'Вже є', tone: 'green' },
  overlap: { label: 'Перетин', tone: 'amber' },
  problem: { label: 'Проблема', tone: 'red' },
} as const
export const transferStates = {
  created: { label: 'Створено', tone: 'green' },
  unverified: { label: 'Створено, не звірено', tone: 'amber' },
  unknown: { label: 'Результат невідомий', tone: 'amber' },
  refused: { label: 'Не створено', tone: 'red' },
  notSent: { label: 'Не надіслано', tone: 'purple' },
  skipped: { label: 'Пропущено', tone: 'blue' },
} as const
export const maxPluText = 254
export const pluStatuses = {
  match: { label: 'Є в PLU', tone: 'green' },
  differs: { label: 'Відрізняється', tone: 'amber' },
  blocked: { label: 'Помилка в записі', tone: 'red' },
  missing: { label: 'Немає в PLU', tone: 'blue' },
} as const
export type PluStatus = keyof typeof pluStatuses
export type PluRow = { entry: Entry; date: string; from: string; to: string; code: string; text: string; status: PluStatus; notes: PluNote[]; plu?: PluEntry; own: OwnTime | null }
export type OwnTime = { date: string; from: string; to: string }
export type PluNote = { text: string; tone?: 'red' | 'amber' }
export type PluExtra = { plu: PluEntry; note?: string }
export type PluComparison = { rows: PluRow[]; extras: PluExtra[] }

const appealLinkSource = '^\\s*(?:(?:Відповідь на Online-звернення|Ответ на Online-обращение|Answer to Online-appeal)\\s+)?'
  + 'https?:\\/\\/support\\.it-enterprise\\.com\\/(?:Inner)?TaskDetails\\.aspx\\?TaskCode=(\\d+)\\s*'
// Посилання на задачу на початку опису: за шаблоном ITA (разом із зоною заявника «З:Прізвище:») або вписане вручну.
const appealLink = new RegExp(appealLinkSource + '[:;,–—-]?\\s*(?:З:[^:\\n]*:\\s*)?', 'i')
const appealPrefix = new RegExp(appealLinkSource + ';', 'i')

/** Із «Найменування для журналу» лишає тільки посилання на звернення до «;» включно, а без посилання — порожній рядок. */
export const pluPrefix = (value: Value | undefined) => (typeof value === 'string' && appealPrefix.exec(value)?.[0].trimStart()) || ''

export type ItaTask = { code: string; title: string; description: string; url: string; workLogName: string; ownPluPrefix: string }
/** Готує опис роботи до копіювання. Не відхиляється: якщо префікс дізнатися не вдалося, повертає пояснення. */
export type JournalText = (value: Value | undefined, taskId: Value | undefined) => Promise<{ text: string; warning?: string }>
export const itaPrefix = (task: ItaTask) => pluPrefix(task.workLogName) || task.ownPluPrefix

/** Чи треба спитати в ITA про префікс, перш ніж копіювати опис: у задачі є код, а префікса немає ні в ній, ні в тексті. */
export const prefixUnknown = (value: Value | undefined, task?: Entry) =>
  !!task && typeof value === 'string' && !!value.trim() && !appealLink.test(value) && !pluPrefix(task.values.pluPrefix) &&
  /^(?:PLD[\s-]*)?[1-9]\d*$/i.test(String(task.values.code ?? '').trim())

/** Опис роботи для PLU: префікс задачі та текст запису. Текст, який уже починається з посилання, лишається як є. */
export function pluText(value: Value | undefined, task?: Entry) {
  const text = typeof value === 'string' ? value : ''
  const prefix = pluPrefix(task?.values.pluPrefix)
  return !prefix || !text.trim() || appealLink.test(text) ? text : prefix + text.trimStart()
}

const withoutAppealLink = (text: string) => text.replace(appealLink, '')
const normalize = (text: string) => text.replace(/\r\n?/g, '\n').split('\n').map(line => line.trimEnd()).join('\n').trim()
const length = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n').length

/** Поля журналу, без яких порівняти записи неможливо. */
export function pluJournalReady(journal?: Entity) {
  const has = (id: string, ...types: string[]) => journal?.definition.fields.some(field => field.id === id && types.includes(field.type))
  return !!(has('text', 'text', 'longText') && has('start', 'dateTime') && has('end', 'dateTime') &&
    journal?.definition.fields.some(field => field.id === 'task' && field.type === 'relation' && field.targetEntityId === 'tasks'))
}

const mainZone = 'Europe/Kyiv'

/** У PLU завжди київський час. Пояс журналу задає його подання, що переводить час у київський, інакше це пояс комп’ютера. Null означає, що журнал і так ведеться за Києвом. */
export function pluZone(workspace: Workspace): ViewTimeZone | null {
  const views = workspace.entities.find(entity => entity.id === 'journal')?.definition.views
  const source = views?.find(view => view.timeZone?.target === mainZone && view.timeZone.source !== mainZone)?.timeZone?.source
    ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  return source === mainZone || source === 'Europe/Kiev' ? null : { source, target: mainZone }
}

/** Чий час видно в колонках подання. Коли журнал ведеться за Києвом, підпис зайвий. */
export function shownZone(workspace: Workspace, entity: Entity, view: View) {
  if (view.timeZone && view.timeZone.source !== view.timeZone.target) return { id: view.timeZone.target, main: view.timeZone.target === mainZone }
  const zone = entity.id === 'journal' ? pluZone(workspace) : null
  return zone && { id: view.timeZone?.target ?? zone.source, main: false }
}

export const pluTime = (value: Value | undefined, zone: ViewTimeZone | null) =>
  typeof value !== 'string' ? '' : zone ? convertViewTime(value, zone) ?? '' : value

/** Час із журналу, якщо для PLU його переведено. */
export function ownTime(entry: Entry | undefined, zone: ViewTimeZone | null): OwnTime | null {
  const { start, end } = entry?.values ?? {}
  return zone && typeof start === 'string' && typeof end === 'string'
    ? { date: start.slice(0, 10), from: start.slice(11), to: end.slice(11) } : null
}

type Local = Omit<PluRow, 'status' | 'notes' | 'plu'> & { start: number | null; end: number | null }

function localRow(entry: Entry, tasks: Map<string, Entry>, zone: ViewTimeZone | null): Local {
  const { text } = entry.values
  const task = tasks.get(String(entry.values.task ?? ''))
  const from = pluTime(entry.values.start, zone)
  const to = pluTime(entry.values.end, zone)
  return {
    entry, own: ownTime(entry, zone), date: (from || to).slice(0, 10), from: from.slice(11), to: to.slice(11), text: pluText(text, task),
    code: String(task?.values.code ?? '').trim(), start: wallTime(from), end: wallTime(to),
  }
}

function problems(row: Local) {
  const notes: string[] = []
  if (row.start === null || row.end === null) notes.push('Вкажіть початок і кінець.')
  else if (row.end <= row.start) notes.push('Кінець має бути пізніше за початок.')
  else if (Math.floor(row.start / 86_400_000) !== Math.floor(row.end / 86_400_000)) notes.push('За київським часом запис переходить через північ: розділіть його за днями.')
  if (!/^[1-9]\d*$/.test(row.code)) notes.push('У задачі немає числового коду ITA.')
  if (!row.text.trim()) notes.push('Опис порожній.')
  if (length(row.text) > maxPluText) notes.push('Опис ' + (row.text === row.entry.values.text ? '' : 'разом із префіксом задачі ') + 'має ' + length(row.text) + ' символів, у PLU вміщується ' + maxPluText + '.')
  if (row.entry.values.entryFromA === true) notes.push('Запис з «А»: така передача поки не реалізована, внесіть його в ITA вручну.')
  return notes
}

/**
 * Зіставляє записи журналу за період із рядками PLU. Кожен рядок PLU відповідає щонайбільше одному запису.
 * Запис упізнається передусім за описом і задачею, а час лише порівнюється, за київським поясом.
 * Тип роботи не порівнюється: ITA його не повертає.
 */
export function comparePlu(workspace: Workspace, plu: PluEntry[], from: string, to: string): PluComparison {
  const tasks = new Map(workspace.records.filter(row => row.entityId === 'tasks').map(row => [row.id, row]))
  const zone = pluZone(workspace)
  const locals = workspace.records.filter(row => row.entityId === 'journal').map(row => localRow(row, tasks, zone))
    .filter(row => row.date >= from && row.date <= to)
    .sort((a, b) => (a.date + a.from).localeCompare(b.date + b.from) || a.entry.id.localeCompare(b.entry.id))
  const free = new Set(plu)
  const found = new Map<Local, PluEntry>()
  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3))

  function pair(same: (row: Local, item: PluEntry) => boolean) {
    for (const row of locals) {
      if (found.has(row)) continue
      // Однаковий опис може повторюватися за день, тож береться найближчий за часом рядок.
      const [item] = [...free].filter(entry => entry.date === row.date && same(row, entry))
        .sort((a, b) => Math.abs(minutes(a.from) - minutes(row.from)) - Math.abs(minutes(b.from) - minutes(row.from)))
      if (!item) continue
      found.set(row, item)
      free.delete(item)
    }
  }
  const time = (row: Local, item: PluEntry) => row.from === item.from && row.to === item.to
  const code = (row: Local, item: PluEntry) => row.code === String(item.code)
  const bare = (row: Local, item: PluEntry) => !!row.text.trim() && normalize(withoutAppealLink(row.text)) === normalize(withoutAppealLink(item.text))
  const link = (row: Local, item: PluEntry) => {
    const [own, other] = [appealLink.exec(row.text)?.[1], appealLink.exec(item.text)?.[1]]
    return !own || !other || own === other
  }
  pair((row, item) => time(row, item) && code(row, item) && normalize(row.text) === normalize(item.text))
  pair((row, item) => time(row, item) && code(row, item) && bare(row, item) && link(row, item))
  pair((row, item) => code(row, item) && bare(row, item))
  pair((row, item) => time(row, item) && bare(row, item))
  pair(bare)
  pair((row, item) => time(row, item) && code(row, item))

  function differences(row: Local, item: PluEntry) {
    const notes: PluNote[] = []
    if (!time(row, item)) notes.push({ tone: 'amber', text: 'Час не збігається: у PLU ' + item.from + '–' + item.to + '.' })
    if (!code(row, item)) notes.push({ tone: 'amber', text: 'Задача не збігається: у PLU ' + item.code + '.' })
    if (!bare(row, item)) notes.push({ tone: 'amber', text: 'Опис не збігається: у PLU «' + item.text.trim() + '».' })
    else if (!link(row, item)) notes.push({ tone: 'amber', text: 'Посилання на звернення не збігається: у PLU ' + appealLink.exec(item.text)?.[1] + '.' })
    return notes
  }
  const crosses = (a: { date: string; from: string; to: string }, b: { date: string; from: string; to: string }) =>
    a.date === b.date && !!a.from && !!a.to && !!b.from && !!b.to && minutes(a.from) < minutes(b.to) && minutes(b.from) < minutes(a.to)

  const rows = locals.map((row): PluRow => {
    const base = { entry: row.entry, own: row.own, date: row.date, from: row.from, to: row.to, code: row.code, text: row.text }
    const item = found.get(row)
    if (item) {
      const notes = differences(row, item)
      const status = notes.some(note => note.tone) ? 'differs' : 'match'
      if (row.entry.values.entryFromA === true) notes.push({ text: 'Тип «А» звірте в ITA: застосунок його не бачить.' })
      return { ...base, plu: item, notes, status }
    }
    const inJournal = locals.filter(other => other !== row && crosses(row, other)).map((other): PluNote => ({ tone: 'amber',
      text: 'Перетин у журналі ' + other.from + '–' + other.to + (other.code ? ', ' + (other.code === row.code ? 'та сама задача' : 'задача ' + other.code) : '') + '.' }))
    // Рядок із цими годинами й задачею вже зіставлено з іншим записом: у журналі, схоже, дубль.
    if (plu.some(other => other.date === row.date && time(row, other) && code(row, other)))
      return { ...base, status: 'differs', notes: [{ tone: 'amber', text: 'Ця задача на цей час у PLU вже є, але з описом іншого запису журналу.' }, ...inJournal] }
    const errors = problems(row)
    return { ...base, status: errors.length ? 'blocked' : 'missing', notes: [
      ...errors.map((text): PluNote => ({ tone: 'red', text })),
      ...row.entry.values.transferred === true ? [{ tone: 'red', text: 'Позначено «Передано в ITA», але в PLU за цей день такого запису немає.' } as const] : [],
      ...plu.filter(other => crosses(row, other)).map((other): PluNote => ({ tone: 'amber',
        text: 'Перетин із PLU ' + other.from + '–' + other.to + ', ' + (code(row, other) ? 'та сама задача' : 'задача ' + other.code) + '.' })),
      ...inJournal,
    ] }
  })

  const twin = (a: PluEntry, b: PluEntry) => a !== b && a.date === b.date && a.from === b.from && a.to === b.to && a.code === b.code && normalize(a.text) === normalize(b.text)
  const extras = plu.filter(item => free.has(item)).map((item): PluExtra =>
    ({ plu: item, note: plu.some(other => twin(item, other)) ? 'Дубль у PLU.' : undefined }))
  return { rows, extras }
}

export const spanMinutes = (rows: { from: string; to: string }[]) => rows.reduce((sum, row) => {
  if (!row.from || !row.to) return sum
  const minutes = (Number(row.to.slice(0, 2)) - Number(row.from.slice(0, 2))) * 60 + Number(row.to.slice(3)) - Number(row.from.slice(3))
  return sum + Math.max(0, minutes)
}, 0)
