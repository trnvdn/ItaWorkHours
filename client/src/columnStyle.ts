import type { CSSProperties } from 'react'
import { colorContrast, hexColor, onColor } from './appearance'

export const columnAligns = { left: 'Ліворуч', center: 'По центру', right: 'Праворуч' } as const
export type ColumnAlign = keyof typeof columnAligns
export type ColumnStyle = {
  bold?: boolean; italic?: boolean; color?: string | null; background?: string | null; align?: ColumnAlign | null
}
type Surface = { ink: string; sheet: string }

// Нижче цього контрасту власний колір тексту не застосовується, щоб текст не зникав на фоні теми.
export const minColumnContrast = 3
const validColor = (value?: string | null) => value && hexColor(value) ? value : undefined

export const hasColumnStyle = (style?: ColumnStyle | null) =>
  !!style && !!(style.bold || style.italic || validColor(style.color) || validColor(style.background) || style.align)

// Власний колір тексту діє лише якщо він читабельний на фоні колонки; з власним фоном без придатного кольору
// беремо чорний або білий, а не колір теми.
export function columnTextColor(style: ColumnStyle, surface: Surface) {
  const color = validColor(style.color)
  const background = validColor(style.background)
  if (color && colorContrast(color, background ?? surface.sheet) >= minColumnContrast) return color
  return background ? onColor(background) : undefined
}

export function columnContrast(style: ColumnStyle, surface: Surface) {
  const background = validColor(style.background)
  return colorContrast(validColor(style.color) ?? (background ? onColor(background) : surface.ink), background ?? surface.sheet)
}

export function columnAttrs(style: ColumnStyle | null | undefined, part: 'head' | 'cell', surface: Surface) {
  if (!hasColumnStyle(style)) return {}
  const background = validColor(style!.background)
  const color = columnTextColor(style!, surface)
  const classes = [style!.bold && 'col-bold', style!.italic && 'col-italic', color && 'col-color', background && part === 'cell' && 'col-bg']
  const css: Record<string, string> = {}
  if (color) css.color = color
  if (background) css[part === 'cell' ? '--cell-bg' : 'background'] = background
  return {
    className: classes.filter(Boolean).join(' ') || undefined,
    style: css as CSSProperties,
    'data-align': style!.align || undefined,
  }
}
