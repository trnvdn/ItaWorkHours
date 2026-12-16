export const shortcutActions = {
  edit: { label: 'Редагувати вибраний рядок', keys: ['F4'] },
  create: { label: 'Створити запис', keys: ['F7', 'KeyN'] },
  duplicate: { label: 'Створити за зразком', keys: ['Ctrl+F7'] },
  delete: { label: 'Відкрити підтвердження видалення', keys: ['F8', 'Delete'] },
  previous: { label: 'Вибрати попередній рядок', keys: ['ArrowUp'] },
  next: { label: 'Вибрати наступний рядок', keys: ['ArrowDown'] },
  rowPrevious: { label: 'Попередній рядок, коли фокус на рядку', keys: ['Shift+Tab'] },
  rowNext: { label: 'Наступний рядок, коли фокус на рядку', keys: ['Tab'] },
  previousEntity: { label: 'Перейти до попередньої сутності', keys: ['Ctrl+Shift+Tab'] },
  nextEntity: { label: 'Перейти до наступної сутності', keys: ['Ctrl+Tab'] },
  search: { label: 'Перейти до пошуку', keys: ['Slash'] },
  clearSearch: { label: 'Очистити пошук', keys: ['Escape'] },
  journal: { label: 'Перейти до журналу', keys: ['KeyJ'] },
  tasks: { label: 'Перейти до задач', keys: ['KeyT'] },
  view: { label: 'Налаштувати поточне подання', keys: ['KeyV'] },
  save: { label: 'Зберегти відкриту форму', keys: ['Ctrl+Enter', 'Ctrl+NumpadEnter', 'Meta+Enter', 'Meta+NumpadEnter'] },
  settings: { label: 'Відкрити налаштування', keys: ['Shift+Slash'] },
  copyField: { label: 'Копіювати налаштоване поле запису', keys: ['Ctrl+KeyC'] },
} as const

export type ShortcutAction = keyof typeof shortcutActions
export type ShortcutBindings = Record<ShortcutAction, readonly string[]>
export const shortcutIds = Object.keys(shortcutActions) as ShortcutAction[]
export const defaultBindings = Object.fromEntries<readonly string[]>(shortcutIds.map(id => [id, shortcutActions[id].keys])) as ShortcutBindings

const allowedCode = /^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Arrow(?:Up|Down|Left|Right)|Escape|Tab|Space|Enter|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Slash|Backslash|IntlBackslash|Backquote|BracketLeft|BracketRight|Minus|Equal|Semicolon|Quote|Comma|Period|Numpad(?:[0-9]|Enter|Add|Subtract|Multiply|Divide|Decimal|Equal))$/

export const resolveBindings = (bindings: ShortcutBindings | null | undefined): ShortcutBindings => ({ ...defaultBindings, ...bindings })

export function captureBinding(event: KeyboardEvent) {
  if (event.isComposing || event.getModifierState('AltGraph') || !allowedCode.test(event.code)) return null
  return [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Meta', event.code]
    .filter(Boolean).join('+')
}

export function findShortcut(bindings: ShortcutBindings | null | undefined, event: KeyboardEvent) {
  const chord = captureBinding(event)
  const keys = resolveBindings(bindings)
  return chord ? shortcutIds.find(id => keys[id].includes(chord)) : undefined
}

export function canInvokeWhileTyping(event: KeyboardEvent) {
  return event.ctrlKey || event.metaKey || event.altKey || !/^(?:Key|Digit|Space|Slash|Backslash|IntlBackslash|Backquote|Bracket|Minus|Equal|Semicolon|Quote|Comma|Period|Numpad(?!Enter))/.test(event.code)
}

const keyNames: Record<string, string> = {
  Slash: '/', Backslash: '\\', IntlBackslash: 'Intl \\', Backquote: '`', BracketLeft: '[', BracketRight: ']',
  Minus: '-', Equal: '=', Semicolon: ';', Quote: "'", Comma: ',', Period: '.',
  Escape: 'Esc', Space: 'Пробіл', Meta: 'Win', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
}

export function bindingLabel(binding: string) {
  return binding.split('+').map(part => keyNames[part] ?? part.replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num ')).join(' + ')
}
