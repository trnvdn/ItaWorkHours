import { wallTime } from './timeInput'
import type { Entity, Entry, Value, Workspace } from './model'

export type PluEntry = {
  id: number; date: string; from: string; to: string; code: number; text: string
  objectCode: string; orderCode: string; place: string
}
export type PluDay = { date: string; from: string; to?: string | null; total?: string | null }
export type PluJournal = { userName: string; entries: PluEntry[]; skipped: number; days: PluDay[]; daysError?: string | null }
export type PluTask = { code: string; title: string; objectCode: string; orderCode: string }

export type PluDraft = { date: string; from: string; to: string; code: number; text: string; place: string }
export type PluTransfer = {
  id: string; batchId: string; recordId: string; state: keyof typeof transferStates; draft?: PluDraft | null
  pluId?: number | null; message?: string | null; createdAt: string; checkedAt?: string | null
}

export const pluPlaces = { Д: 'робота вдома', К: 'відрядження', Г: 'готель', Я: 'інше' } as const
export const transferStates = {
  sending: { label: 'Надсилається', tone: 'amber' },
  created: { label: 'Створено', tone: 'green' },
  unverified: { label: 'Створено, не звірено', tone: 'amber' },
  unknown: { label: 'Результат невідомий', tone: 'amber' },
  refused: { label: 'Не створено', tone: 'purple' },
  notSent: { label: 'Не надіслано', tone: 'purple' },
  skipped: { label: 'Пропущено', tone: 'blue' },
  dismissed: { label: 'Знято', tone: 'blue' },
} as const
/** Рядок у PLU є або може бути, тож переносити запис удруге не можна. */
export const activeTransfer = (row: PluTransfer) => row.state === 'sending' || row.state === 'created' || row.state === 'unverified' || row.state === 'unknown'

export const maxPluText = 254
export const pluStatuses = {
  match: { label: 'Є в PLU', tone: 'green' },
  differs: { label: 'Відрізняється', tone: 'amber' },
  overlap: { label: 'Перетин', tone: 'amber' },
  blocked: { label: 'Потребує уваги', tone: 'amber' },
  missing: { label: 'Немає в PLU', tone: 'blue' },
} as const
export type PluStatus = keyof typeof pluStatuses
export type PluRow = { entry: Entry; date: string; from: string; to: string; code: string; text: string; status: PluStatus; notes: string[]; plu?: PluEntry }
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

type Local = Omit<PluRow, 'status' | 'notes' | 'plu'> & { start: number | null; end: number | null }

function localRow(entry: Entry, tasks: Map<string, Entry>): Local {
  const { start, end, text } = entry.values
  const task = tasks.get(String(entry.values.task ?? ''))
  const from = typeof start === 'string' ? start : ''
  const to = typeof end === 'string' ? end : ''
  return {
    entry, date: (from || to).slice(0, 10), from: from.slice(11), to: to.slice(11), text: pluText(text, task),
    code: String(task?.values.code ?? '').trim(), start: wallTime(start), end: wallTime(end),
  }
}

function problems(row: Local) {
  const notes: string[] = []
  if (row.start === null || row.end === null) notes.push('Вкажіть початок і кінець.')
  else if (row.end <= row.start) notes.push('Кінець має бути пізніше за початок.')
  else if (String(row.entry.values.start).slice(0, 10) !== String(row.entry.values.end).slice(0, 10)) notes.push('Запис переходить через північ: розділіть його за днями.')
  if (!/^[1-9]\d*$/.test(row.code)) notes.push('У задачі немає числового коду ITA.')
  if (!row.text.trim()) notes.push('Опис порожній.')
  if (length(row.text) > maxPluText) notes.push('Опис ' + (row.text === row.entry.values.text ? '' : 'разом із префіксом задачі ') + 'має ' + length(row.text) + ' символів, у PLU вміщується ' + maxPluText + '.')
  if (row.entry.values.entryFromA === true) notes.push('Запис з «А»: така передача поки не реалізована, внесіть його в ITA вручну.')
  return notes
}

/**
 * Зіставляє записи журналу за період із рядками PLU. Кожен рядок PLU відповідає щонайбільше одному запису.
 * Тип роботи не порівнюється: ITA його не повертає.
 */
export function comparePlu(workspace: Workspace, plu: PluEntry[], from: string, to: string, transfers: PluTransfer[] = []): PluComparison {
  const tasks = new Map(workspace.records.filter(row => row.entityId === 'tasks').map(row => [row.id, row]))
  const locals = workspace.records.filter(row => row.entityId === 'journal').map(row => localRow(row, tasks))
    .filter(row => row.date >= from && row.date <= to)
    .sort((a, b) => (a.date + a.from).localeCompare(b.date + b.from) || a.entry.id.localeCompare(b.entry.id))
  const free = new Set(plu)
  const found = new Map<Local, { plu: PluEntry; note?: string }>()
  const attempts = new Map(transfers.filter(activeTransfer).map(row => [row.recordId, row]))
  const linked = new Set(locals.filter(row => attempts.get(row.entry.id)?.pluId != null))

  function pair(note: string | undefined, same: (row: Local, item: PluEntry) => boolean) {
    for (const row of locals) {
      if (found.has(row) || linked.has(row)) continue
      for (const item of free) {
        if (item.date !== row.date || !same(row, item)) continue
        found.set(row, { plu: item, note })
        free.delete(item)
        break
      }
    }
  }
  const time = (row: Local, item: PluEntry) => row.from === item.from && row.to === item.to
  const code = (row: Local, item: PluEntry) => row.code === String(item.code)
  const bare = (row: Local, item: PluEntry) => normalize(withoutAppealLink(row.text)) === normalize(withoutAppealLink(item.text))
  for (const row of linked) {
    const item = plu.find(entry => entry.id === attempts.get(row.entry.id)?.pluId)
    if (!item) continue
    const same = item.date === row.date && time(row, item) && code(row, item) && bare(row, item)
    found.set(row, { plu: item, note: same ? undefined : 'Запис змінено після перенесення.' })
    free.delete(item)
  }
  const changed = new Set([...found.keys()].filter(row => found.get(row)?.note))
  pair(undefined, (row, item) => time(row, item) && code(row, item) && normalize(row.text) === normalize(item.text))
  pair('Опис відрізняється лише посиланням на звернення на початку.', (row, item) => {
    const [own, other] = [appealLink.exec(row.text)?.[1], appealLink.exec(item.text)?.[1]]
    return time(row, item) && code(row, item) && bare(row, item) && (!own || !other || own === other)
  })
  const matched = new Set(found.keys())
  pair('Посилання на інше звернення.', (row, item) => time(row, item) && code(row, item) && bare(row, item))
  pair('Інший опис.', (row, item) => time(row, item) && code(row, item))
  pair('Інша задача.', time)
  pair('Інший час.', (row, item) => code(row, item) && !!row.text.trim() && bare(row, item))

  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3))
  const crosses = (a: { date: string; from: string; to: string }, b: { date: string; from: string; to: string }) =>
    a.date === b.date && !!a.from && !!a.to && !!b.from && !!b.to && minutes(a.from) < minutes(b.to) && minutes(b.from) < minutes(a.to)

  const rows = locals.map((row): PluRow => {
    const base = { entry: row.entry, date: row.date, from: row.from, to: row.to, code: row.code, text: row.text }
    const pairing = found.get(row)
    if (pairing) {
      const notes = pairing.note ? [pairing.note] : []
      if (row.entry.values.entryFromA === true) notes.push('Тип «А» звірте в ITA: застосунок його не бачить.')
      return { ...base, plu: pairing.plu, notes, status: matched.has(row) && !changed.has(row) ? 'match' : 'differs' }
    }
    if (linked.has(row)) return { ...base, status: 'differs', notes: ['Рядок №' + attempts.get(row.entry.id)?.pluId + ' створено, але в PLU його не видно.'] }
    const notes = problems(row)
    if (attempts.has(row.entry.id)) notes.push('Результат перенесення невідомий: з’ясуйте його в історії перенесень.')
    else if (row.entry.values.transferred === true) notes.push('Позначено «Передано в ITA», але рядка в PLU не знайдено.')
    const overlaps = [
      ...plu.filter(item => crosses(row, item)).map(item => 'Перетин із PLU ' + item.from + '–' + item.to + ', задача ' + item.code + '.'),
      ...locals.filter(other => other !== row && crosses(row, other)).map(other => 'Перетин у журналі ' + other.from + '–' + other.to + '.'),
    ]
    return { ...base, notes: [...notes, ...overlaps], status: notes.length ? 'blocked' : overlaps.length ? 'overlap' : 'missing' }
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
