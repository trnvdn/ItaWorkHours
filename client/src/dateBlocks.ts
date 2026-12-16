import { formatDateInput, parseDateInput } from './timeInput'

export type Kind = 'day' | 'month' | 'year' | 'hour' | 'minute' | 'period'
export type Block = { kind: Kind; text: string }
export type DateInputRules = {
  dateInputCheck: 'block' | 'leave'
  dateInputCorrection: 'reject' | 'clamp'
  dateInputAutoAdvance: boolean
}
export const defaultRules: DateInputRules = { dateInputCheck: 'block', dateInputCorrection: 'reject', dateInputAutoAdvance: true }
export const dateInputChecks = {
  block: 'Одразу після заповнення блоку', leave: 'Після виходу з поля',
} as const
export const dateInputCorrections = {
  reject: 'Не приймати та показати повідомлення', clamp: 'Виправляти до найближчого допустимого значення',
} as const

const limits: Record<Kind, number> = { day: 2, month: 2, year: 4, hour: 2, minute: 2, period: 2 }
const separators: Record<Kind, string> = { day: '', month: '.', year: '.', hour: ' ', minute: ':', period: ' ' }
const monthNames = Array.from({ length: 12 }, (_, index) =>
  new Date(2000, index, 1).toLocaleString('uk-UA', { month: 'long' }))
const pad = (value: number, length: number) => String(value).padStart(length, '0')
const isLeap = (year: number) => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)

export const daysIn = (month: number, year: number | null) =>
  month === 2 ? (year === null || isLeap(year) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31

export function emptyBlocks(withTime: boolean, use12HourClock: boolean): Block[] {
  const kinds: Kind[] = ['day', 'month', 'year', ...withTime ? ['hour', 'minute'] as Kind[] : [], ...withTime && use12HourClock ? ['period'] as Kind[] : []]
  return kinds.map(kind => ({ kind, text: '' }))
}

export const renderBlocks = (blocks: Block[]) =>
  blocks.map(block => separators[block.kind] + (block.text || '').padEnd(limits[block.kind], '_')).join('')
export const isEmpty = (blocks: Block[]) => blocks.every(block => !block.text)
export const isComplete = (block: Block) => block.text.length === limits[block.kind]

export function blockSpans(blocks: Block[]) {
  let position = 0
  return blocks.map(block => {
    const start = position + separators[block.kind].length
    position = start + limits[block.kind]
    return { start, end: position }
  })
}

/** Block under a caret position and the digit offset inside it. */
export function locate(blocks: Block[], position: number) {
  const spans = blockSpans(blocks)
  const found = spans.findIndex(span => position <= span.end)
  const index = found < 0 ? spans.length - 1 : found
  return { index, offset: Math.min(Math.max(position - spans[index].start, 0), blocks[index].text.length) }
}

const find = (blocks: Block[], kind: Kind) => blocks.find(block => block.kind === kind)
const numeric = (block?: Block) => block && isComplete(block) ? Number(block.text) : null

type Check = { ok: true } | { ok: false; message: string; fixed: string }

function checkBlock(blocks: Block[], index: number, text: string, use12HourClock: boolean): Check {
  const kind = blocks[index].kind
  const value = Number(text)
  const bounded = (low: number, high: number, message: string): Check => value >= low && value <= high
    ? { ok: true } : { ok: false, message, fixed: pad(Math.min(Math.max(value, low), high), limits[kind]) }
  if (kind === 'month') return bounded(1, 12, 'Місяць має бути від 01 до 12.')
  if (kind === 'year') return bounded(1, 9999, 'Рік має бути від 0001 до 9999.')
  if (kind === 'hour') return use12HourClock ? bounded(1, 12, 'Години мають бути від 01 до 12.') : bounded(0, 23, 'Години мають бути від 00 до 23.')
  if (kind === 'minute') return bounded(0, 59, 'Хвилини мають бути від 00 до 59.')
  if (kind === 'period') return { ok: true }
  const month = numeric(find(blocks, 'month'))
  const year = numeric(find(blocks, 'year'))
  const validMonth = month !== null && month >= 1 && month <= 12 ? month : null
  const maximum = validMonth ? daysIn(validMonth, year !== null && year >= 1 ? year : null) : 31
  if (value >= 1 && value <= maximum) return { ok: true }
  const name = validMonth ? monthNames[validMonth - 1][0].toLocaleUpperCase('uk') + monthNames[validMonth - 1].slice(1) : ''
  return { ok: false, fixed: pad(Math.min(Math.max(value, 1), maximum), 2),
    message: validMonth && value >= 1
      ? name + (year ? ' ' + year : '') + ' має ' + maximum + ' ' + (maximum === 31 ? 'день' : 'днів') + ': дня ' + value + ' не існує.'
      : 'День має бути від 01 до ' + maximum + '.' }
}

/** First problem among the filled blocks, or an empty string. */
export function validate(blocks: Block[], use12HourClock: boolean) {
  for (const kind of ['month', 'year', 'day', 'hour', 'minute'] as const) {
    const index = blocks.findIndex(block => block.kind === kind)
    if (index < 0 || !isComplete(blocks[index])) continue
    const check = checkBlock(blocks, index, blocks[index].text, use12HourClock)
    if (!check.ok) return check.message
  }
  return ''
}

export function isFinished(blocks: Block[], use12HourClock: boolean) {
  return blocks.every(block => block.kind === 'period' ? block.text !== '' : isComplete(block)) && !validate(blocks, use12HourClock)
}

export function toValue(blocks: Block[], withTime: boolean, use12HourClock: boolean) {
  if (isEmpty(blocks)) return null
  const display = renderBlocks(blocks)
  return isFinished(blocks, use12HourClock) ? parseDateInput(display, withTime, use12HourClock) ?? display : display
}

/** Writes `text` into a block. Returns `rejected` when the rules refuse it, `note` when it was corrected. */
export function setBlock(blocks: Block[], index: number, text: string, rules: DateInputRules, use12HourClock: boolean) {
  let next = blocks.map((block, position) => position === index ? { ...block, text } : block)
  let note = ''
  if (rules.dateInputCheck === 'block' && text.length === limits[blocks[index].kind]) {
    const check = checkBlock(next, index, text, use12HourClock)
    if (!check.ok && rules.dateInputCorrection === 'reject') return { blocks, rejected: true, note: check.message }
    if (!check.ok) {
      next = next.map((block, position) => position === index ? { ...block, text: check.fixed } : block)
      note = check.message + ' Значення виправлено на ' + check.fixed + '.'
    }
  }
  const kind = blocks[index].kind
  if (rules.dateInputCheck === 'block' && rules.dateInputCorrection === 'clamp' && (kind === 'month' || kind === 'year')) {
    const day = next.findIndex(block => block.kind === 'day')
    if (day >= 0 && isComplete(next[day])) {
      const check = checkBlock(next, day, next[day].text, use12HourClock)
      if (!check.ok) {
        next = next.map((block, position) => position === day ? { ...block, text: check.fixed } : block)
        note = check.message + ' День виправлено на ' + check.fixed + '.'
      }
    }
  }
  return { blocks: next, rejected: false, note }
}

/** Runs when the field loses focus: pads one-digit blocks and, when configured, clamps invalid ones. */
export function finish(blocks: Block[], rules: DateInputRules, use12HourClock: boolean) {
  let next = blocks.map(block => block.text && block.kind !== 'year' && block.kind !== 'period' && !isComplete(block)
    ? { ...block, text: block.text.padStart(2, '0') } : block)
  if (rules.dateInputCorrection === 'clamp') {
    for (const kind of ['month', 'year', 'day', 'hour', 'minute'] as const) {
      const index = next.findIndex(block => block.kind === kind)
      if (index < 0 || !isComplete(next[index])) continue
      const check = checkBlock(next, index, next[index].text, use12HourClock)
      if (!check.ok) next = next.map((block, position) => position === index ? { ...block, text: check.fixed } : block)
    }
  }
  return next
}

/** Fills blocks from free text (paste, drop, assistive input). Letters are dropped, separators split blocks. */
export function fromText(text: string, template: Block[], rules: DateInputRules, use12HourClock: boolean, withTime: boolean) {
  const cleaned = text.trim()
  const parsed = parseDateInput(cleaned, withTime, use12HourClock)
  const source = parsed ? formatDateInput(parsed, use12HourClock) : cleaned
  const tokens = /[\s./:-]/.test(source) ? source.split(/\s+|[./:-]/) : null
  const digits = source.replace(/\D/g, '')
  let cursor = 0
  const values = template.map((block, index) => {
    if (block.kind === 'period') {
      const word = (tokens?.[index] ?? source.match(/[ap]m?\s*$/i)?.[0] ?? '').toLocaleLowerCase()
      return word.startsWith('p') ? 'PM' : word.startsWith('a') ? 'AM' : ''
    }
    if (tokens) return (tokens[index] ?? '').replace(/\D/g, '').slice(0, limits[block.kind])
    const part = digits.slice(cursor, cursor + limits[block.kind])
    cursor += part.length
    return part
  })
  let blocks = template.map(block => ({ ...block, text: '' }))
  let note = ''
  for (const kind of ['month', 'year', 'day', 'hour', 'minute', 'period'] as const) {
    const index = blocks.findIndex(block => block.kind === kind)
    if (index < 0 || !values[index]) continue
    const result = setBlock(blocks, index, values[index], rules, use12HourClock)
    blocks = result.blocks
    note = result.note || note
  }
  return { blocks, note }
}

export function fromValue(value: string, withTime: boolean, use12HourClock: boolean, rules: DateInputRules) {
  return fromText(formatDateInput(value, use12HourClock), emptyBlocks(withTime, use12HourClock), rules, use12HourClock, withTime)
}

export const separatorCode = (event: { key: string; code: string }) =>
  ['.', '-', ':', ' ', '/', ','].includes(event.key) || ['Period', 'NumpadDecimal', 'Minus', 'NumpadSubtract', 'Slash', 'Space'].includes(event.code)

export const blockLimit = (kind: Kind) => limits[kind]

/** Removes the characters covered by a selection; `first` is where the caret lands. */
export function removeRange(blocks: Block[], from: number, to: number) {
  const spans = blockSpans(blocks)
  let first = null as { index: number; offset: number } | null
  const next = blocks.map((block, index) => {
    const low = Math.max(from, spans[index].start) - spans[index].start
    const high = Math.min(to, spans[index].end) - spans[index].start
    if (high <= low || low >= block.text.length) return block
    first ??= { index, offset: low }
    return { ...block, text: block.kind === 'period' ? '' : block.text.slice(0, low) + block.text.slice(high) }
  })
  return { blocks: first ? next : blocks, first }
}
