import { useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown, Plus, X } from 'lucide-react'

type Option = { id: string; name: string }
export function RelationSelect({ label, options, value, required, change, create, searchPlaceholder = 'Пошук за кодом або назвою' }: {
  label: string; options: Option[]; value: string; required?: boolean; change: (value: string | null) => void
  searchPlaceholder?: string
  create?: (query: string) => void
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const activeOption = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlighted, setHighlighted] = useState(-1)
  const terms = query.toLocaleLowerCase('uk').trim().split(/\s+/)
  const filtered = options.filter(option => terms.every(term => option.name.toLocaleLowerCase('uk').includes(term)))
  const createOption = !filtered.length && create && (query.trim() || !options.length) ? create : undefined
  const optionCount = filtered.length + Number(Boolean(createOption))
  const selected = options.find(option => option.id === value)
  useEffect(() => {
    if (open && highlighted >= 0) activeOption.current?.scrollIntoView({ block: 'nearest' })
  }, [highlighted, open])

  function show() {
    setQuery('')
    setHighlighted(-1)
    setOpen(true)
  }
  function choose(option: Option) {
    change(option.id)
    setOpen(false)
  }
  function createTask() {
    setOpen(false)
    createOption?.(query.trim())
  }

  return <div className="relation-combobox" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }}>
    <div className="relation-input">
      <input role="combobox" type="text" aria-label={label} aria-autocomplete="list" aria-expanded={open}
        aria-controls={open ? id : undefined} aria-activedescendant={open && highlighted >= 0 && highlighted < optionCount ? id + '-' + highlighted : undefined}
        aria-required={required || undefined} autoComplete="off"
        ref={element => {
          input.current = element
          element?.setCustomValidity(required && !selected ? 'Виберіть запис зі списку.' : '')
        }}
        placeholder={open ? searchPlaceholder : selected?.name ?? 'Виберіть…'}
        value={open ? query : selected?.name ?? ''}
        onFocus={show}
        onClick={() => { if (!open) show() }}
        onChange={event => {
          setOpen(true)
          setQuery(event.target.value)
          setHighlighted(0)
        }}
        onKeyDown={event => {
          if (event.key === 'Escape' && open) {
            event.preventDefault()
            event.stopPropagation()
            setOpen(false)
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            if (!open) show()
            if (!optionCount) return
            const direction = event.key === 'ArrowDown' ? 1 : -1
            setHighlighted(index => open && index >= 0
              ? (index + direction + optionCount) % optionCount
              : direction > 0 ? 0 : optionCount - 1)
          } else if (event.key === 'Enter' && open) {
            event.preventDefault()
            const option = filtered[highlighted]
            if (option) choose(option)
            else if (highlighted === 0 && createOption) createTask()
          }
        }} />
      {selected && <button className="relation-clear button icon ghost" type="button" aria-label={'Очистити: ' + label}
        onMouseDown={event => event.preventDefault()} onClick={() => { change(null); input.current?.focus(); show() }}><X size={15} /></button>}
      <button type="button" className="relation-toggle button icon ghost" aria-label={'Список: ' + label} tabIndex={-1}
        onMouseDown={event => event.preventDefault()} onClick={() => {
          input.current?.focus()
          if (open) setOpen(false)
          else show()
        }}><ChevronDown size={17} /></button>
    </div>
    {open && <div className="relation-options" id={id} role="listbox" aria-label={label}>
      {!filtered.length && <div className="relation-empty" role="status">{options.length ? 'Збігів немає' : 'Немає доступних записів'}</div>}
      {filtered.map((option, index) => <div key={option.id} id={id + '-' + index} role="option"
        ref={index === highlighted ? activeOption : undefined} aria-selected={option.id === value}
        className={'relation-option' + (index === highlighted ? ' highlighted' : '')}
        onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>
        <span>{option.name}</span>{option.id === value && <Check size={16} />}
      </div>)}
      {createOption && <div id={id + '-0'} role="option" aria-selected={false} aria-label="Створити задачу"
        ref={highlighted === 0 ? activeOption : undefined}
        className={'relation-option relation-create' + (highlighted === 0 ? ' highlighted' : '')}
        onMouseDown={event => event.preventDefault()} onClick={createTask}>
        <Plus size={16} aria-hidden="true" /> Створити задачу
      </div>}
    </div>}
  </div>
}
