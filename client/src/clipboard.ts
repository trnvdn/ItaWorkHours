import type { Value } from './model'

export async function copyText(value: Value | undefined) {
  try {
    await navigator.clipboard.writeText(String(value ?? ''))
    return true
  } catch { return false }
}
