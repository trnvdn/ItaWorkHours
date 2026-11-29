import type { ReactNode } from 'react'
import { appearancePalette, colorContrast, colorRoles, hexColor, presets } from './appearance'
import type { Appearance, PresetId } from './appearance'

export function AppearanceEditor({ value, change, help }: {
  value: Appearance; change: (appearance: Appearance) => void; help: ReactNode
}) {
  const colors = appearancePalette(value)
  const lowContrast = [
    colorContrast(colors.ink, colors.sheet),
    colorContrast(colors.ink, colors.surface),
    colorContrast(colors.buttonText, colors.button),
  ].some(ratio => ratio < 4.5)

  return <fieldset className="appearance-settings">
    <legend>Оформлення {help}</legend>
    <div className="form-row">
      <label>Тема<select aria-label="Тема" value={value.theme} onChange={event => {
        const theme = event.target.value as Appearance['theme']
        const colors = Object.fromEntries(Object.entries(value.colors ?? {}).filter(([, color]) => hexColor(color)))
        const customBase = theme === 'custom' && value.theme !== 'custom' && !Object.keys(colors).length
          ? value.theme : value.customBase
        change({ theme, customBase, colors })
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
  </fieldset>
}
