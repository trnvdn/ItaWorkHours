import type { ReactNode } from 'react'
import {
  appearancePalette, colorContrast, colorRoles, defaultFont, defaultMonoFont, fontFamilies, hexColor, maxSize, minSize,
  monoFonts, presets, sizeRoles,
} from './appearance'
import type { Appearance, FontId, MonoFontId, PresetId, SizeRole } from './appearance'

export function AppearanceEditor({ value, change, help }: {
  value: Appearance; change: (appearance: Appearance) => void; help: ReactNode
}) {
  const colors = appearancePalette(value)
  const lowContrast = [
    colorContrast(colors.ink, colors.sheet),
    colorContrast(colors.ink, colors.surface),
    colorContrast(colors.buttonText, colors.button),
  ].some(ratio => ratio < 4.5)

  const customFonts = (value.font && value.font !== defaultFont) || (value.monoFont && value.monoFont !== defaultMonoFont) ||
    Object.values(value.sizes ?? {}).some(percent => percent !== 100)

  return <fieldset className="appearance-settings">
    <legend>Оформлення {help}</legend>
    <div className="form-row">
      <label>Тема<select aria-label="Тема" value={value.theme} onChange={event => {
        const theme = event.target.value as Appearance['theme']
        const colors = Object.fromEntries(Object.entries(value.colors ?? {}).filter(([, color]) => hexColor(color)))
        const customBase = theme === 'custom' && value.theme !== 'custom' && !Object.keys(colors).length
          ? value.theme : value.customBase
        change({ ...value, theme, customBase, colors })
      }}>
        {Object.entries(presets).map(([id, preset]) => <option key={id} value={id}>{preset.label}</option>)}
        <option value="custom">Власна палітра</option>
      </select></label>
      {value.theme === 'custom' && <label>Основа палітри<select aria-label="Основа палітри" value={value.customBase}
        onChange={event => change({ ...value, customBase: event.target.value as PresetId })}>
        {Object.entries(presets).map(([id, preset]) => <option key={id} value={id}>{preset.label}</option>)}
      </select></label>}
    </div>
    {value.theme === 'custom' && <>
      <div className="palette-fields">
        {Object.entries(colorRoles).map(([key, label]) => {
          const role = key as keyof typeof colorRoles
          const text = value.colors?.[role] ?? colors[role]
          const setColor = (color: string) => change({ ...value, colors: { ...value.colors, [role]: color } })
          return <div className="palette-field" key={key}>
            <span>{label}</span>
            <input type="color" aria-label={'Вибрати: ' + label} value={colors[role]} onChange={event => setColor(event.target.value)} />
            <input aria-label={label} value={text} maxLength={7} required pattern="#[0-9a-fA-F]{6}" spellCheck={false}
              aria-invalid={!hexColor(text)} onChange={event => setColor(event.target.value)} />
          </div>
        })}
      </div>
      {lowContrast && <p className="palette-warning" role="status">Деякі кольори тексту й фону мають низький контраст.</p>}
      <button type="button" className="button outline small palette-reset" disabled={!Object.keys(value.colors ?? {}).length}
        onClick={() => change({ ...value, colors: {} })}>Скинути кольори до основи</button>
    </>}
    <div className="font-settings">
      <h3>Шрифти й розміри</h3>
      <div className="form-row">
        <label>Шрифт<select aria-label="Шрифт" value={value.font ?? defaultFont}
          onChange={event => change({ ...value, font: event.target.value as FontId })}>
          {Object.entries(fontFamilies).map(([id, font]) => <option key={id} value={id}>{font.label}</option>)}
        </select></label>
        <label>Моноширинний шрифт<select aria-label="Моноширинний шрифт" value={value.monoFont ?? defaultMonoFont}
          onChange={event => change({ ...value, monoFont: event.target.value as MonoFontId })}>
          {Object.entries(monoFonts).map(([id, font]) => <option key={id} value={id}>{font.label}</option>)}
        </select></label>
      </div>
      <div className="size-fields">
        {Object.entries(sizeRoles).map(([key, label]) => {
          const role = key as SizeRole
          const percent = value.sizes?.[role] ?? 100
          return <label className="size-field" key={key}>
            <span>{label}</span>
            <input type="range" aria-label={'Розмір: ' + label} min={minSize} max={maxSize} step={5} value={percent}
              onChange={event => change({ ...value, sizes: { ...value.sizes, [role]: Number(event.target.value) } })} />
            <output>{percent}%</output>
          </label>
        })}
      </div>
      <p className="font-sample">Приклад тексту: Журнал робочого часу, 16.12.2026 · 09:00 – 10:30</p>
      <button type="button" className="button outline small palette-reset" disabled={!customFonts}
        onClick={() => change({ ...value, font: null, monoFont: null, sizes: null })}>Скинути шрифти й розміри</button>
    </div>
  </fieldset>
}
