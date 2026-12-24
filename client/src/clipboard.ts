import type { Entity, Field, Value } from './model'

let latestCopy = 0

export async function copyText(value: Value | undefined | Promise<string>) {
  const copy = ++latestCopy
  try {
    // Дозвіл на буфер діє лише одразу після натискання, тому текст, який ще готується, передаємо обіцянкою.
    if (value instanceof Promise) await navigator.clipboard.write([new ClipboardItem({ 'text/plain': value.then(text => {
      if (copy !== latestCopy) throw new Error('Superseded by a newer copy.')
      return text
    }) })])
    else await navigator.clipboard.writeText(String(value ?? ''))
    return true
  } catch {
    // Новіше копіювання вже в буфері: старе просто відкидаємо, це не помилка.
    return copy !== latestCopy
  }
}

const defaultCopyFieldIds: Record<string, string> = { tasks: 'code', journal: 'text' }

export function copyFieldFor(entity: Entity, place: 'row' | 'card'): Field | undefined {
  const { fields, titleFieldId, copyFieldId, cardCopyFieldId } = entity.definition
  const copyable = (id?: string | null) => fields.find(field => field.id === id && field.type !== 'duration' && field.type !== 'taskDuration')
  return copyable(place === 'row' ? copyFieldId : cardCopyFieldId) ?? copyable(defaultCopyFieldIds[entity.id]) ?? copyable(titleFieldId)
}
