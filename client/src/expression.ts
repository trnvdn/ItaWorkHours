// Невелика мова виразів для статистики: числа, арифметика, порівняння, функції й посилання [Назва показника].
// Усі тривалості у виразах — у ГОДИНАХ (десяткових), результат конвертується у формат показника окремо.
// Без eval: токенізатор + рекурсивний спуск + обчислювач. Дата й набір неробочих днів передаються параметрами.

export class ExprError extends Error {
  pos?: number
  constructor(message: string, pos?: number) {
    super(message)
    this.pos = pos
  }
}
export const errorText = (error: ExprError) => error.pos == null ? error.message : error.message + ' (позиція ' + (error.pos + 1) + ')'

type Token = { kind: 'num' | 'id' | 'str' | 'ref' | 'op' | 'end'; text: string; value?: number; pos: number }
export type Node =
  | { type: 'num'; value: number }
  | { type: 'ref'; name: string; pos: number }
  | { type: 'word'; name: string }
  | { type: 'un'; op: string; arg: Node }
  | { type: 'bin'; op: string; left: Node; right: Node; pos: number }
  | { type: 'call'; name: string; args: Node[]; pos: number }

export const normalizeName = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('uk')

const operators = ['<=', '>=', '==', '!=', '<>', '&&', '||', '+', '-', '*', '/', '%', '(', ')', ',', ';', '<', '>', '=', '!']

function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  let index = 0
  while (index < text.length) {
    const char = text[index]
    if (/\s/.test(char)) { index++; continue }
    if (/\d/.test(char)) {
      let end = index
      while (/\d/.test(text[end] ?? '')) end++
      // Кома між цифрами без пробілів — десятковий роздільник; роздільник аргументів — «;» або кома з пробілом.
      if (/[.,]/.test(text[end] ?? '') && /\d/.test(text[end + 1] ?? '')) {
        end++
        while (/\d/.test(text[end] ?? '')) end++
      }
      tokens.push({ kind: 'num', text: text.slice(index, end), value: Number(text.slice(index, end).replace(',', '.')), pos: index })
      index = end
    } else if (/[\p{L}_]/u.test(char)) {
      let end = index
      while (/[\p{L}\p{N}_]/u.test(text[end] ?? '')) end++
      tokens.push({ kind: 'id', text: text.slice(index, end), pos: index })
      index = end
    } else if (char === '[') {
      const end = text.indexOf(']', index)
      if (end < 0) throw new ExprError('Відсутня закриваюча «]» у посиланні', index)
      if (!text.slice(index + 1, end).trim()) throw new ExprError('Порожнє посилання на показник', index)
      tokens.push({ kind: 'ref', text: text.slice(index + 1, end), pos: index })
      index = end + 1
    } else if (char === "'" || char === '"') {
      const end = text.indexOf(char, index + 1)
      if (end < 0) throw new ExprError('Відсутня закриваюча лапка', index)
      tokens.push({ kind: 'str', text: text.slice(index + 1, end), pos: index })
      index = end + 1
    } else {
      const operator = operators.find(item => text.startsWith(item, index))
      if (!operator) throw new ExprError('Недопустимий символ «' + char + '»', index)
      tokens.push({ kind: 'op', text: operator, pos: index })
      index += operator.length
    }
  }
  tokens.push({ kind: 'end', text: '', pos: text.length })
  return tokens
}

const wordOf = (node: Node) => node.type === 'word' ? node.name : ''
export const periods = ['month', 'week', 'year'] as const
export type Period = (typeof periods)[number]
const workdayFunctions = ['workdays', 'workdaystotal', 'workdaysleft']
// [мінімум, максимум] кількості аргументів; максимум Infinity — будь-яка кількість.
const arity: Record<string, [number, number]> = {
  round: [1, 2], floor: [1, 1], ceil: [1, 1], abs: [1, 1], min: [1, Infinity], max: [1, Infinity], if: [3, 3],
  workdays: [0, 2], workdaystotal: [0, 1], workdaysleft: [0, 1],
}

export function parse(text: string): Node {
  const tokens = tokenize(text)
  let at = 0
  const peek = () => tokens[at]
  const isOp = (...items: string[]) => peek().kind === 'op' && items.includes(peek().text)
  const describe = (token: Token) => token.kind === 'end' ? 'Вираз обірвано' : 'Несподіваний фрагмент «' + (token.kind === 'ref' ? '[' + token.text + ']' : token.text) + '»'

  function level(next: () => Node, items: string[]): Node {
    let left = next()
    while (isOp(...items)) {
      const token = tokens[at++]
      left = { type: 'bin', op: token.text, left, right: next(), pos: token.pos }
    }
    return left
  }
  const or = (): Node => level(and, ['||'])
  const and = (): Node => level(compare, ['&&'])
  const compare = (): Node => level(sum, ['<', '>', '<=', '>=', '==', '=', '!=', '<>'])
  const sum = (): Node => level(product, ['+', '-'])
  const product = (): Node => level(unary, ['*', '/', '%'])
  function unary(): Node {
    if (isOp('-', '+', '!')) {
      const token = tokens[at++]
      const arg = unary()
      return token.text === '+' ? arg : { type: 'un', op: token.text, arg }
    }
    return primary()
  }
  function primary(): Node {
    const token = tokens[at++]
    if (token.kind === 'num') return { type: 'num', value: token.value! }
    if (token.kind === 'ref') return { type: 'ref', name: token.text, pos: token.pos }
    if (token.kind === 'op' && token.text === '(') {
      const inner = or()
      if (!isOp(')')) throw new ExprError(peek().kind === 'end' ? 'Відсутня закриваюча «)»' : describe(peek()) + ': очікується «)»', peek().pos)
      at++
      return inner
    }
    if (token.kind === 'id') {
      if (!isOp('(')) throw new ExprError('Невідоме слово «' + token.text + '»; для посилання на показник пиши [Назва]', token.pos)
      return call(token)
    }
    throw new ExprError(describe(token), token.pos)
  }
  function call(name: Token): Node {
    at++
    const key = name.text.toLowerCase()
    const range = arity[key]
    if (!range) throw new ExprError('Невідома функція «' + name.text + '»', name.pos)
    const args: Node[] = []
    const words = workdayFunctions.includes(key)
    if (!isOp(')')) {
      for (;;) {
        const token = peek()
        if (words) {
          if (token.kind !== 'id' && token.kind !== 'str') throw new ExprError('Тут очікується month, week, year або today', token.pos)
          at++
          args.push({ type: 'word', name: token.text.trim().toLowerCase() })
        } else args.push(or())
        if (!isOp(',', ';')) break
        at++
      }
    }
    if (!isOp(')')) throw new ExprError(peek().kind === 'end' ? 'Відсутня закриваюча «)»' : describe(peek()) + ': очікується «,» або «)»', peek().pos)
    at++
    if (args.length < range[0] || args.length > range[1])
      throw new ExprError('Функція ' + name.text + ' приймає ' + (range[1] === Infinity ? 'щонайменше ' + range[0] : range[0] === range[1] ? range[0] : 'від ' + range[0] + ' до ' + range[1]) + ' аргумент(ів), а передано ' + args.length, name.pos)
    if (words) {
      const seen = args.map(wordOf)
      const bad = seen.find((word, index) => !(word === 'today' && key === 'workdays' ? true : (periods as readonly string[]).includes(word)) || seen.indexOf(word) !== index)
      if (bad) throw new ExprError('Невідомий або повторений аргумент «' + bad + '» у ' + name.text + ': очікується ' + (key === 'workdays' ? 'month, week, year, today' : 'month, week, year'), name.pos)
    }
    return { type: 'call', name: key, args, pos: name.pos }
  }

  const root = or()
  if (peek().kind !== 'end') throw new ExprError(isOp(')') ? 'Зайва закриваюча «)»' : describe(peek()) + ': очікується оператор', peek().pos)
  return root
}

export function references(node: Node, found: { name: string; pos: number }[] = []) {
  if (node.type === 'ref') found.push({ name: node.name, pos: node.pos })
  else if (node.type === 'un') references(node.arg, found)
  else if (node.type === 'bin') { references(node.left, found); references(node.right, found) }
  else if (node.type === 'call') node.args.forEach(arg => references(arg, found))
  return found
}

const day = 86_400_000
const utc = (iso: string) => { const [year, month, date] = iso.split('-').map(Number); return Date.UTC(year, month - 1, date) }
// Календарна арифметика на UTC-півночі, без переведення миттєвостей у локальні дати.
const isoOf = (time: number) => new Date(time).toISOString().slice(0, 10)

function periodRange(period: Period, localDate: string): [number, number] {
  const now = utc(localDate)
  const date = new Date(now)
  if (period === 'week') {
    const start = now - (date.getUTCDay() + 6) % 7 * day
    return [start, start + 6 * day]
  }
  if (period === 'year') return [Date.UTC(date.getUTCFullYear(), 0, 1), Date.UTC(date.getUTCFullYear(), 11, 31)]
  return [Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1), Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)]
}

function countWorkdays(from: number, to: number, nonWorking: ReadonlySet<string>) {
  let count = 0
  for (let time = from; time <= to; time += day) {
    const weekday = new Date(time).getUTCDay()
    if (weekday !== 0 && weekday !== 6 && !nonWorking.has(isoOf(time))) count++
  }
  return count
}

// Робочі дні періоду: поточного, що вже минули (без сьогодні або разом із ним), загалом або ті, що лишилися (разом із сьогодні).
export function workdays(kind: 'elapsed' | 'total' | 'left', period: Period, includeToday: boolean, localDate: string, nonWorking: ReadonlySet<string>) {
  const [start, end] = periodRange(period, localDate)
  const now = utc(localDate)
  if (kind === 'total') return countWorkdays(start, end, nonWorking)
  if (kind === 'left') return countWorkdays(now, end, nonWorking)
  return countWorkdays(start, includeToday ? now : now - day, nonWorking)
}

export type Environment = {
  localDate: string; nonWorking: ReadonlySet<string>
  resolve: (name: string, pos: number) => number
}

const round = (value: number, digits: number) => {
  const factor = 10 ** digits
  return Math.sign(value) * Math.round(Math.abs(value) * factor) / factor
}

export function evaluate(node: Node, env: Environment): number {
  if (node.type === 'num') return node.value
  if (node.type === 'ref') return env.resolve(node.name, node.pos)
  if (node.type === 'word') throw new ExprError('Несподіване слово «' + node.name + '»')
  if (node.type === 'un') {
    const value = evaluate(node.arg, env)
    return node.op === '-' ? -value : value === 0 ? 1 : 0
  }
  if (node.type === 'bin') {
    const left = evaluate(node.left, env)
    if (node.op === '&&') return left !== 0 && evaluate(node.right, env) !== 0 ? 1 : 0
    if (node.op === '||') return left !== 0 || evaluate(node.right, env) !== 0 ? 1 : 0
    const right = evaluate(node.right, env)
    switch (node.op) {
      case '+': return left + right
      case '-': return left - right
      case '*': return left * right
      case '/': case '%':
        if (right === 0) throw new ExprError('Ділення на нуль', node.pos)
        return node.op === '/' ? left / right : left % right
      case '<': return left < right ? 1 : 0
      case '>': return left > right ? 1 : 0
      case '<=': return left <= right ? 1 : 0
      case '>=': return left >= right ? 1 : 0
      case '==': case '=': return left === right ? 1 : 0
      default: return left !== right ? 1 : 0
    }
  }
  if (node.name === 'if') return evaluate(node.args[0], env) !== 0 ? evaluate(node.args[1], env) : evaluate(node.args[2], env)
  if (workdayFunctions.includes(node.name)) {
    const words = node.args.map(wordOf)
    const period = (words.find(word => word !== 'today') ?? 'month') as Period
    const kind = node.name === 'workdays' ? 'elapsed' : node.name === 'workdaystotal' ? 'total' : 'left'
    return workdays(kind, period, words.includes('today'), env.localDate, env.nonWorking)
  }
  const values = node.args.map(arg => evaluate(arg, env))
  switch (node.name) {
    case 'round': return round(values[0], values[1] == null ? 0 : Math.min(10, Math.max(0, Math.trunc(values[1]))))
    case 'floor': return Math.floor(values[0])
    case 'ceil': return Math.ceil(values[0])
    case 'abs': return Math.abs(values[0])
    case 'min': return Math.min(...values)
    default: return Math.max(...values)
  }
}

export function evaluateText(text: string, env: Environment) {
  const value = evaluate(parse(text), env)
  if (!Number.isFinite(value)) throw new ExprError('Результат не є числом')
  return value
}

const dateLine = /^(?:(\d{4})-(\d{2})-(\d{2})|(\d{2})\.(\d{2})\.(\d{4}))$/
export const maxNonWorkingDays = 400

// Неробочі дні: по одній даті в рядку, ДД.ММ.РРРР або РРРР-ММ-ДД. Повертає відсортовані унікальні ISO-дати або помилку.
export function parseNonWorkingDays(text: string): { dates: string[] } | { error: string } {
  const dates = new Set<string>()
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim()
    if (!line) continue
    const match = dateLine.exec(line)
    const year = Number(match?.[1] ?? match?.[6]), month = Number(match?.[2] ?? match?.[5]), date = Number(match?.[3] ?? match?.[4])
    const check = new Date(Date.UTC(year, month - 1, date))
    if (!match || year < 1900 || check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== date)
      return { error: 'Рядок ' + (index + 1) + ': «' + line + '» — невірна дата. Потрібен формат ДД.ММ.РРРР або РРРР-ММ-ДД.' }
    dates.add(isoOf(check.getTime()))
  }
  if (dates.size > maxNonWorkingDays) return { error: 'Неробочих днів може бути не більше ' + maxNonWorkingDays + '.' }
  return { dates: [...dates].sort() }
}
export const nonWorkingText = (dates?: string[] | null) => (dates ?? []).map(date => date.slice(8) + '.' + date.slice(5, 7) + '.' + date.slice(0, 4)).join('\n')

// [підпис, опис, що вставити в вираз]
export const expressionFunctions = [
  ['workdays(month)', 'робочі дні періоду, що вже минули (без сьогодні); період — month, week або year', 'workdays()'],
  ['workdays(month; today)', 'те саме, але разом із сьогоднішнім днем', 'workdays(month; today)'],
  ['workdaysTotal(month)', 'усього робочих днів у періоді', 'workdaysTotal()'],
  ['workdaysLeft(month)', 'робочі дні, що лишилися, разом із сьогодні', 'workdaysLeft()'],
  ['round(x; цифр)', 'округлення (за замовчуванням до цілого)', 'round()'],
  ['floor(x), ceil(x), abs(x)', 'округлення вниз, вгору, модуль', 'abs()'],
  ['min(a; b; …), max(a; b; …)', 'менше або більше з чисел', 'max()'],
  ['if(умова; а; б)', 'а, якщо умова істинна (< > <= >= == != && ||), інакше б', 'if()'],
] as const
