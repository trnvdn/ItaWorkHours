export const colorRoles = {
  frame: 'Зовнішній фон',
  chrome: 'Навігація і верхня панель',
  sheet: 'Таблиця',
  surface: 'Вікна та поля вводу',
  ink: 'Основний текст',
  muted: 'Другорядний текст',
  edge: 'Межі полів і кнопок',
  accent: 'Акцент і позначки',
  button: 'Фон основної кнопки',
  buttonText: 'Текст основної кнопки',
  danger: 'Помилки та видалення',
  success: 'Підтвердження і статуси',
} as const

type ColorRole = keyof typeof colorRoles
type Palette = Record<ColorRole, string>
type Preset = { label: string; dark: boolean; palette: Palette }

export const presets = {
  almanac: { label: 'Almanac · світла', dark: false, palette: {
    frame: '#dce3ea', chrome: '#e6ebf0', sheet: '#f2f5f8', surface: '#f7f9fc',
    ink: '#182534', muted: '#536173', edge: '#66778a', accent: '#8d245c',
    button: '#8d245c', buttonText: '#fcf3f8', danger: '#902836', success: '#1d624e',
  } },
  paper: { label: 'Папір · тепла світла', dark: false, palette: {
    frame: '#eee5d6', chrome: '#f3ebdd', sheet: '#fbf6ed', surface: '#fffaf1',
    ink: '#31291f', muted: '#67594c', edge: '#877461', accent: '#8b421d',
    button: '#8b421d', buttonText: '#fff6eb', danger: '#9c2c28', success: '#356238',
  } },
  graphite: { label: 'Графіт · темна', dark: true, palette: {
    frame: '#111418', chrome: '#191d22', sheet: '#20252b', surface: '#272d34',
    ink: '#edf1f5', muted: '#adb8c4', edge: '#788898', accent: '#f4a0c6',
    button: '#a52d66', buttonText: '#fff5fa', danger: '#ff9da4', success: '#8ad8b9',
  } },
  midnight: { label: 'Опівніч · темно-синя', dark: true, palette: {
    frame: '#101828', chrome: '#152136', sheet: '#1b2a42', surface: '#22334e',
    ink: '#edf4ff', muted: '#afc0dc', edge: '#758db3', accent: '#a7bfff',
    button: '#a7bfff', buttonText: '#142139', danger: '#ffa6ad', success: '#88dac6',
  } },
} satisfies Record<string, Preset>

export type PresetId = keyof typeof presets

export const fontFamilies = {
  manrope: { label: 'Manrope (стандартний)', stack: "'Manrope Variable', 'Segoe UI', sans-serif" },
  inter: { label: 'Inter', stack: "'Inter Variable', 'Segoe UI', sans-serif" },
  segoe: { label: 'Segoe UI', stack: "'Segoe UI', system-ui, sans-serif" },
  arial: { label: 'Arial', stack: "Arial, Helvetica, sans-serif" },
  verdana: { label: 'Verdana', stack: "Verdana, Geneva, sans-serif" },
  tahoma: { label: 'Tahoma', stack: "Tahoma, 'Segoe UI', sans-serif" },
  georgia: { label: 'Georgia (із засічками)', stack: "Georgia, 'Times New Roman', serif" },
  times: { label: 'Times New Roman (із засічками)', stack: "'Times New Roman', Times, serif" },
} as const
export const monoFonts = {
  default: { label: 'Cascadia Mono (стандартний)', stack: "'Cascadia Mono', Consolas, ui-monospace, monospace" },
  jetbrains: { label: 'JetBrains Mono', stack: "'JetBrains Mono Variable', Consolas, ui-monospace, monospace" },
  consolas: { label: 'Consolas', stack: "Consolas, 'Courier New', monospace" },
  courier: { label: 'Courier New', stack: "'Courier New', Courier, monospace" },
} as const
export type FontId = keyof typeof fontFamilies
export type MonoFontId = keyof typeof monoFonts
export const defaultFont: FontId = 'manrope'
export const defaultMonoFont: MonoFontId = 'default'

export const sizeRoles = {
  ui: 'Інтерфейс (весь текст застосунку)',
  cell: 'Клітинки таблиці',
  header: 'Заголовки колонок і груп',
  heading: 'Великі заголовки',
  mono: 'Моноширинний текст (дати, числа, код)',
} as const
export type SizeRole = keyof typeof sizeRoles
export const minSize = 70
export const maxSize = 160

export type Appearance = {
  theme: PresetId | 'custom'
  customBase: PresetId
  colors?: Partial<Palette> | null
  font?: FontId | null
  monoFont?: MonoFontId | null
  sizes?: Partial<Record<SizeRole, number>> | null
}
export const defaultAppearance: Appearance = { theme: 'almanac', customBase: 'almanac' }
export const hexColor = (value: string) => /^#[0-9a-f]{6}$/i.test(value)

export function appearancePalette(appearance: Appearance): Palette {
  const base = presets[appearance.theme === 'custom' ? appearance.customBase : appearance.theme] ?? presets.almanac
  if (appearance.theme !== 'custom' || !appearance.colors) return base.palette
  const palette = { ...base.palette }
  for (const role of Object.keys(colorRoles) as ColorRole[]) {
    const value = appearance.colors[role]
    if (value && hexColor(value)) palette[role] = value
  }
  return palette
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(index => {
    const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4
  })
  return .2126 * r + .7152 * g + .0722 * b
}

export function colorContrast(left: string, right: string) {
  const a = luminance(left)
  const b = luminance(right)
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
}

export function onColor(background: string) {
  return colorContrast(background, '#101317') >= colorContrast(background, '#fafbfe') ? '#101317' : '#fafbfe'
}

export function applyAppearance(appearance = defaultAppearance) {
  const root = document.documentElement
  const c = appearancePalette(appearance)
  const mix = (foreground: string, percent: number, background: string) =>
    `color-mix(in srgb, ${foreground} ${percent}%, ${background})`
  const dark = appearance.theme === 'custom' ? luminance(c.surface) < .18 : presets[appearance.theme].dark
  root.style.colorScheme = dark ? 'dark' : 'light'
  const tokens = {
    frame: c.frame, chrome: c.chrome, sheet: c.sheet, surface: c.surface, ink: c.ink, muted: c.muted,
    edge: c.edge, accent: c.accent, focus: c.accent, button: c.button, 'button-ink': c.buttonText,
    'button-hover': mix(c.button, 86, onColor(c.button)), 'ink-2': mix(c.ink, 82, c.surface),
    control: mix(c.ink, 7, c.sheet), hover: mix(c.accent, 10, c.sheet),
    rule: mix(c.edge, 40, c.sheet), 'rule-strong': c.edge,
    'accent-ink': onColor(c.accent), 'accent-soft': mix(c.accent, 15, c.sheet),
    danger: c.danger, 'danger-ink': onColor(c.danger), 'danger-soft': mix(c.danger, 13, c.surface),
    success: c.success, 'success-ink': onColor(c.success), 'success-soft': mix(c.success, 15, c.sheet),
    warning: dark ? '#f2c285' : '#785018',
    'warning-soft': mix(dark ? '#b97c37' : '#a76a22', 14, c.sheet),
  }
  for (const [key, value] of Object.entries(tokens)) {
    if (appearance.theme === 'almanac') root.style.removeProperty('--color-' + key)
    else root.style.setProperty('--color-' + key, value)
  }
  const fontFamily = fontFamilies[appearance.font as FontId]
  const monoFamily = monoFonts[appearance.monoFont as MonoFontId]
  const fonts = {
    '--font-body': appearance.font !== defaultFont ? fontFamily?.stack : undefined,
    '--font-mono': appearance.monoFont !== defaultMonoFont ? monoFamily?.stack : undefined,
  }
  for (const [key, value] of Object.entries(fonts)) {
    if (value) root.style.setProperty(key, value)
    else root.style.removeProperty(key)
  }
  for (const role of Object.keys(sizeRoles) as SizeRole[]) {
    const percent = appearance.sizes?.[role]
    if (percent && percent !== 100 && percent >= minSize && percent <= maxSize) root.style.setProperty('--scale-' + role, String(percent / 100))
    else root.style.removeProperty('--scale-' + role)
  }
}
