import type { Entity, Field, Value } from './model'

export async function copyText(value: Value | undefined) {
  try {
    await navigator.clipboard.writeText(String(value ?? ''))
    return true
  } catch { return false }
}

const defaultCopyFieldIds: Record<string, string> = { tasks: 'code', journal: 'text' }

export function copyFieldFor(entity: Entity, place: 'row' | 'card'): Field | undefined {
  const { fields, titleFieldId, copyFieldId, cardCopyFieldId } = entity.definition
  const copyable = (id?: string | null) => fields.find(field => field.id === id && field.type !== 'duration' && field.type !== 'taskDuration')
  return copyable(place === 'row' ? copyFieldId : cardCopyFieldId) ?? copyable(defaultCopyFieldIds[entity.id]) ?? copyable(titleFieldId)
}
