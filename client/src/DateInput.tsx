import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { ClipboardEvent, KeyboardEvent } from 'react'
import { CalendarDays, Clock3 } from 'lucide-react'
import { formatDateInput, parseDateInput } from './timeInput'
import { localNow } from './model'
import { DateTimePicker } from './DateTimePicker'
import {
  blockLimit, blockSpans, emptyBlocks, finish, fromText, fromValue, isComplete, isEmpty, locate,
  removeRange, renderBlocks, separatorCode, setBlock, toValue, validate,
} from './dateBlocks'
import type { Block, DateInputRules } from './dateBlocks'

export function DateInput({ label, value, withTime, use12HourClock, required, showNow, rules, change }: {
  label: string; value: string; withTime: boolean; use12HourClock: boolean
  required?: boolean; showNow: boolean; rules: DateInputRules; change: (value: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  const pickerId = useId()
  const hintId = useId()
  const toggle = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const pointer = useRef(false)
  const mode = (withTime ? 'time' : 'date') + (use12HourClock ? '12' : '24')
  const [blocks, setBlocks] = useState(() => fromValue(value, withTime, use12HourClock, rules).blocks)
  const [seen, setSeen] = useState({ value, mode })
  const [focused, setFocused] = useState(false)
  const [touched, setTouched] = useState(false)
  const [note, setNote] = useState('')
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null)
  if (seen.value !== value || seen.mode !== mode) {
    setSeen({ value, mode })
    setBlocks(fromValue(value, withTime, use12HourClock, rules).blocks)
  }
  const shown = formatDateInput(value, use12HourClock)
  const formatted = parseDateInput(shown, withTime, use12HourClock)
  const format = withTime ? 'ДД.ММ.РРРР ГГ:ХХ' + (use12HourClock ? ' AM/PM' : '') : 'ДД.ММ.РРРР'
  const spans = blockSpans(blocks)
  const empty = isEmpty(blocks)
  const problem = validate(blocks, use12HourClock)
  const incomplete = !empty && !blocks.every(block => block.kind === 'period' ? block.text : isComplete(block))
  const message = note || (rules.dateInputCheck === 'block' || touched ? problem : '')
  const text = empty && !focused ? '' : renderBlocks(blocks)
  const whole = (index: number) => ({ start: spans[index].start, end: spans[index].end })
  const caret = (index: number, offset: number) => ({ start: spans[index].start + offset, end: spans[index].start + offset })

  useLayoutEffect(() => {
    if (selection && document.activeElement === field.current) field.current?.setSelectionRange(selection.start, selection.end)
  }, [selection])

  useLayoutEffect(() => {
    const panel = popup.current
    const anchor = toggle.current
    const content = panel?.firstElementChild
    if (!open || !panel || !anchor || !content) return
    const reposition = () => {
      const gap = 8
      const bounds = anchor.getBoundingClientRect()
      const below = window.innerHeight - bounds.bottom - gap * 2
      const above = bounds.top - gap * 2
      const height = Math.min(content.getBoundingClientRect().height, window.innerHeight - gap * 2)
      const left = Math.min(bounds.right - panel.offsetWidth, window.innerWidth - panel.offsetWidth - gap)
      const preferredTop = height > below && above > below ? bounds.top - gap - height : bounds.bottom + gap
      panel.style.left = Math.max(gap, left) + 'px'
      panel.style.top = Math.max(gap, Math.min(preferredTop, window.innerHeight - height - gap)) + 'px'
    }
    const repositionOnScroll = (event: Event) => {
      if (!(event.target instanceof Node && panel.contains(event.target))) reposition()
    }
    const sync = (event: ToggleEvent) => { if (event.newState === 'closed') setOpen(false) }
    panel.addEventListener('toggle', sync)
    panel.showPopover()
    reposition()
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', repositionOnScroll, true)
    const resize = new ResizeObserver(reposition)
    resize.observe(content)
    return () => {
      panel.removeEventListener('toggle', sync)
      if (panel.matches(':popover-open')) panel.hidePopover()
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', repositionOnScroll, true)
      resize.disconnect()
    }
  }, [open])

  function update(next: Block[], place?: { start: number; end: number }, notice = '') {
    const emitted = toValue(next, withTime, use12HourClock)
    setBlocks(next)
    setSeen({ value: emitted ?? '', mode })
    setNote(notice)
    if (place) setSelection(place)
    change(emitted)
  }

  function advance(next: Block[], index: number, notice: string) {
    const target = index + 1
    update(next, target < next.length ? next[target].text ? whole(target) : caret(target, 0) : caret(index, next[index].text.length), notice)
  }

  function typeDigit(digit: string, from: number, to: number) {
    let work = blocks
    let { index, offset } = locate(blocks, from)
    if (to > from) {
      const removed = removeRange(blocks, from, to)
      work = removed.blocks
      if (removed.first) ({ index, offset } = removed.first)
    }
    if (work[index].kind === 'period') return
    if (work[index].text.length >= blockLimit(work[index].kind) && offset >= blockLimit(work[index].kind)) {
      if (index + 1 >= work.length || work[index + 1].kind === 'period') return
      index += 1
      offset = 0
    }
    const current = work[index].text
    const candidate = current.slice(0, offset) + digit + current.slice(offset + (current.length >= blockLimit(work[index].kind) ? 1 : 0))
    const result = setBlock(work, index, candidate, rules, use12HourClock)
    if (result.rejected) {
      setNote(result.note)
      setSelection(caret(index, offset))
      return
    }
    if (isComplete(result.blocks[index]) && rules.dateInputAutoAdvance && index + 1 < result.blocks.length) advance(result.blocks, index, result.note)
    else update(result.blocks, caret(index, Math.min(offset + 1, blockLimit(result.blocks[index].kind))), result.note)
  }

  function jump(from: number) {
    const { index } = locate(blocks, from)
    const block = blocks[index]
    if (!block.text) return
    let work = blocks
    let notice = ''
    if (block.text && block.kind !== 'year' && block.kind !== 'period' && !isComplete(block)) {
      const result = setBlock(blocks, index, block.text.padStart(2, '0'), rules, use12HourClock)
      if (result.rejected) {
        setNote(result.note)
        setSelection(caret(index, block.text.length))
        return
      }
      work = result.blocks
      notice = result.note
    }
    advance(work, index, notice)
  }

  function erase(key: string, from: number, to: number) {
    if (to > from) {
      const removed = removeRange(blocks, from, to)
      if (removed.first) update(removed.blocks, caret(removed.first.index, removed.first.offset))
      return
    }
    let { index, offset } = locate(blocks, from)
    if (blocks[index].kind === 'period') { update(blocks.map((block, position) => position === index ? { ...block, text: '' } : block), whole(index)); return }
    const backwards = key === 'Backspace'
    if (backwards && offset === 0) {
      if (index === 0) return
      index -= 1
      offset = blocks[index].text.length
      if (blocks[index].kind === 'period') return
    }
    const text = blocks[index].text
    const cut = backwards ? offset - 1 : offset
    if (cut < 0 || cut >= text.length) return
    update(blocks.map((block, position) => position === index ? { ...block, text: text.slice(0, cut) + text.slice(cut + 1) } : block), caret(index, cut))
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return
    const { key } = event
    const from = event.currentTarget.selectionStart ?? 0
    const to = event.currentTarget.selectionEnd ?? from
    const current = locate(blocks, from)
    const period = blocks[current.index].kind === 'period'
    if (key === 'F2') {
      event.preventDefault()
      setSelection(whole(current.index))
    } else if ((key === 'ArrowUp' || key === 'ArrowDown') && period) {
      event.preventDefault()
      update(blocks.map((block, index) => index === current.index ? { ...block, text: block.text === 'AM' ? 'PM' : 'AM' } : block), whole(current.index))
    } else if (key === 'Backspace' || key === 'Delete') {
      event.preventDefault()
      erase(key, from, to)
    } else if (key.length === 1) {
      event.preventDefault()
      if (/^[0-9]$/.test(key)) typeDigit(key, from, to)
      else if (separatorCode(event)) jump(from)
      else if (period && /^[apAP]$/.test(key)) update(blocks.map((block, index) => index === current.index ? { ...block, text: key.toUpperCase() + 'M' } : block), whole(current.index))
    }
  }

  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault()
    const result = fromText(event.clipboardData.getData('text'), emptyBlocks(withTime, use12HourClock), rules, use12HourClock, withTime)
    if (!isEmpty(result.blocks)) update(result.blocks, undefined, result.note)
  }

  function closePicker() {
    setOpen(false)
    toggle.current?.focus()
  }
  return <div className="date-control">
    <div className="input-with-button">
      <input ref={element => {
        field.current = element
        element?.setCustomValidity(message || (incomplete ? 'Введіть дату у форматі ' + format + '.' : ''))
      }} type="text" aria-label={label} placeholder={format} required={required} value={text}
      inputMode="numeric" autoComplete="off" spellCheck={false}
      aria-invalid={!!message || (touched && incomplete)} aria-describedby={message ? hintId : undefined}
      onMouseDown={() => { pointer.current = true }}
      onFocus={event => {
        setFocused(true)
        setNote('')
        if (!pointer.current) {
          const input = event.currentTarget
          const first = whole(0)
          setSelection(first)
          // The mask text is rendered after focus; select the first block once the browser has placed its own caret.
          window.setTimeout(() => {
            if (document.activeElement === input) input.setSelectionRange(first.start, first.end)
          })
        }
        pointer.current = false
      }}
      onBlur={() => {
        setFocused(false)
        setTouched(true)
        const next = finish(blocks, rules, use12HourClock)
        if (renderBlocks(next) !== renderBlocks(blocks)) update(next)
        else setNote('')
      }}
      onDoubleClick={event => setSelection(whole(locate(blocks, event.currentTarget.selectionStart ?? 0).index))}
      onKeyDown={onKeyDown} onPaste={onPaste} onDrop={event => event.preventDefault()}
      onCut={event => {
        event.preventDefault()
        const from = event.currentTarget.selectionStart ?? 0
        const to = event.currentTarget.selectionEnd ?? from
        event.clipboardData.setData('text/plain', text.slice(from, to))
        erase('Delete', from, to)
      }}
      onChange={event => {
        const result = fromText(event.target.value, emptyBlocks(withTime, use12HourClock), rules, use12HourClock, withTime)
        update(result.blocks, undefined, result.note)
      }} />
      <button ref={toggle} className="button outline icon picker-toggle" type="button"
        aria-label={(withTime ? 'Вибрати дату й час: ' : 'Вибрати дату: ') + label}
        aria-expanded={open} aria-controls={open ? pickerId : undefined} onClick={() => setOpen(current => !current)}>
        {withTime ? <Clock3 size={17} /> : <CalendarDays size={17} />}
      </button>
      {showNow && withTime && <button className="button outline" type="button" onClick={() => {
        change(localNow())
        setOpen(false)
      }}>Зараз</button>}
    </div>
    {message && <small id={hintId} className="date-message" role="alert">{message}</small>}
    {open && <div id={pickerId} ref={popup} popover="auto" className="date-picker-popup">
      <DateTimePicker value={formatted ?? parseDateInput(shown.slice(0, 10), false)}
      withTime={withTime} use12HourClock={use12HourClock}
      close={closePicker} apply={selected => { change(selected); closePicker() }} /></div>}
  </div>
}
