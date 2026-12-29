import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  CircleCheck,
  CircleMinus,
  LibraryBig,
  LoaderCircle,
  Search,
  X,
} from 'lucide-react'
import { statuses, labels, type Metadata, type Status } from '../shared/model.ts'
import type { Notice } from './library.ts'

export const statusIcons = {
  want: Bookmark,
  reading: BookOpen,
  finished: CircleCheck,
  dnf: CircleMinus,
  all: LibraryBig,
}
export function StatusName({ value }: { value: Status }) {
  const Icon = statusIcons[value]
  return (
    <>
      <Icon size={16} />
      {labels[value]}
    </>
  )
}
export function Spinner() {
  return <LoaderCircle aria-label="Loading" className="spin" size={19} />
}
export function Cover({ book, priority = false }: { book: Metadata; priority?: boolean }) {
  const [failed, setFailed] = useState<number | null>(null)
  const color = Array.from(book.title).reduce((a, c) => a + c.charCodeAt(0), 0) % 5
  return (
    <span aria-hidden="true" className={'cover scheme-' + color}>
      {book.coverId && failed !== book.coverId ? (
        <img
          alt=""
          loading={priority ? 'eager' : 'lazy'}
          src={'/api/covers/' + book.coverId}
          onError={() => setFailed(book.coverId)}
        />
      ) : (
        <span className="fallback">
          <span>{book.title}</span>
          <i>✦</i>
          <small>{book.author}</small>
        </span>
      )}
    </span>
  )
}

type PopupProps = {
  label: string
  trigger: ReactNode
  className?: string
  disabled?: boolean
  children: ReactNode
}
export function Popup({ label, trigger, className, disabled, children }: PopupProps) {
  const id = useId()
  const anchor = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const button = anchor.current!,
      box = panel.current!
    function position() {
      if (!box.matches(':popover-open')) return
      const rect = button.getBoundingClientRect()
      const w = box.offsetWidth,
        h = box.offsetHeight
      const top = rect.bottom + 6 + h < innerHeight - 8 ? rect.bottom + 6 : Math.max(8, rect.top - 6 - h)
      box.style.top = top + 'px'
      box.style.left = Math.max(8, Math.min(innerWidth - w - 8, rect.left)) + 'px'
    }
    function beforeToggle() {
      box.style.visibility = 'hidden'
    }
    function toggle() {
      position()
      if (box.matches(':popover-open')) {
        box.style.visibility = 'visible'
        window.addEventListener('resize', position)
        window.addEventListener('scroll', position, true)
        const selected =
          box.querySelector<HTMLButtonElement>('[aria-pressed=true]') ?? box.querySelector('button')
        selected?.focus({ preventScroll: true })
      } else {
        window.removeEventListener('resize', position)
        window.removeEventListener('scroll', position, true)
      }
    }
    box.addEventListener('beforetoggle', beforeToggle)
    box.addEventListener('toggle', toggle)
    return () => {
      box.removeEventListener('beforetoggle', beforeToggle)
      box.removeEventListener('toggle', toggle)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [])
  return (
    <>
      <button
        type="button"
        ref={anchor}
        popoverTarget={id}
        disabled={disabled}
        className={className}
        aria-label={label}
      >
        {trigger}
      </button>
      <div
        role="group"
        aria-label={label}
        id={id}
        ref={panel}
        popover="auto"
        className="popup"
        onClick={(e) => {
          if ((e.target as Element).closest('button')) {
            panel.current?.hidePopover()
            anchor.current?.focus({ preventScroll: true })
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            panel.current?.hidePopover()
            anchor.current?.focus()
          }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const items = [...e.currentTarget.querySelectorAll('button')]
            items[
              (items.indexOf(document.activeElement as HTMLButtonElement) +
                (e.key === 'ArrowDown' ? 1 : -1) +
                items.length) %
                items.length
            ]?.focus()
          }
        }}
      >
        {children}
      </div>
    </>
  )
}
export function StatusChoices({ value, onChoose }: { value?: Status; onChoose: (s: Status) => void }) {
  return statuses.map((s) => (
    <button type="button" key={s} aria-pressed={s === value} onClick={() => onChoose(s)}>
      <StatusName value={s} />
      {value === s && <Check size={17} />}
    </button>
  ))
}
export function StatusPicker({
  value,
  onChoose,
  label,
  disabled,
  className = '',
}: {
  value: Status
  onChoose: (s: Status) => void
  label: string
  disabled?: boolean
  className?: string
}) {
  return (
    <Popup
      label={label + ', ' + labels[value]}
      trigger={
        <>
          <StatusName value={value} />
          <ChevronDown size={14} />
        </>
      }
      disabled={disabled}
      className={'picker ' + value + ' ' + className}
    >
      <StatusChoices
        value={value}
        onChoose={(s) => {
          if (s !== value) onChoose(s)
        }}
      />
    </Popup>
  )
}
export function SearchBox({
  value,
  onChange,
  label,
  placeholder,
  focus = false,
  shortcut = false,
}: {
  value: string
  onChange: (s: string) => void
  label: string
  placeholder: string
  focus?: boolean
  shortcut?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!shortcut) return
    function key(e: KeyboardEvent) {
      if (
        e.key === '/' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !document.querySelector('dialog[open]') &&
        e.target !== input.current
      ) {
        e.preventDefault()
        input.current?.focus()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [shortcut])
  return (
    <div className="searchbox">
      <Search size={19} />
      <input
        type="search"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        ref={input}
        data-focus={focus || undefined}
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value ? (
        <button
          type="button"
          className="icon"
          aria-label={'Clear ' + label.toLowerCase()}
          onClick={() => {
            onChange('')
            input.current?.focus()
          }}
        >
          <X size={17} />
        </button>
      ) : shortcut ? (
        <kbd>/</kbd>
      ) : null}
    </div>
  )
}
export function Toast({
  notice,
  dismiss,
  inside = false,
  outsideFilter,
}: {
  notice: Notice
  dismiss: () => void
  inside?: boolean
  outsideFilter?: boolean
}) {
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    if (inside || notice.error || paused) return
    const t = setTimeout(dismiss, 9000)
    return () => clearTimeout(t)
  }, [notice, dismiss, inside, paused])
  return (
    <div
      className={'toast' + (notice.error ? ' error' : '')}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span role={notice.error ? 'alert' : 'status'}>
        {outsideFilter ? 'Saved · Hidden by filter' : notice.text}
      </span>
      {notice.onAction && (
        <button
          onClick={() => {
            dismiss()
            notice.onAction?.()
          }}
        >
          {notice.action}
        </button>
      )}
      {notice.undo && <button onClick={notice.undo}>Undo</button>}
      <button aria-label="Dismiss" className="icon" onClick={dismiss}>
        <X size={18} />
      </button>
    </div>
  )
}
export type Navigation = { back: () => void; close: () => void; depth: number }
export function Sheet({
  title,
  children,
  nav,
  toast,
  wide = false,
}: {
  title: string
  children: ReactNode
  nav: Navigation
  toast: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    const first = dialog.querySelector<HTMLElement>('[data-focus]') ?? dialog.querySelector('h2')
    first?.focus({ preventScroll: true })
    const viewport = window.visualViewport
    function resize() {
      if (!viewport || viewport.scale !== 1) return
      // On phones with an overlay keyboard, size the sheet to what is
      // actually visible and keep its bottom action above the keyboard.
      const offset = window.innerHeight - viewport.height - viewport.offsetTop
      dialog.style.setProperty('--keyboard', Math.max(0, offset) + 'px')
      dialog.style.setProperty('--visible', viewport.height + 'px')
    }
    resize()
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    return () => {
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      dialog.close()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      className={wide ? 'wide' : ''}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && e.target instanceof HTMLInputElement && !e.nativeEvent.isComposing) {
          e.preventDefault()
          nav.back()
        }
      }}
      onCancel={(e) => {
        e.preventDefault()
        nav.back()
      }}
      onClick={(e) => {
        if (e.target === ref.current) nav.back()
      }}
    >
      <div className="sheet">
        <header className="sheet-head">
          {nav.depth > 1 && (
            <button className="icon" aria-label="Back" onClick={nav.back}>
              <ArrowLeft />
            </button>
          )}
          <h2 tabIndex={-1} id={heading}>
            {title}
          </h2>
          <button className="icon" aria-label="Close" onClick={nav.close}>
            <X />
          </button>
        </header>
        {children}
        {toast}
      </div>
    </dialog>
  )
}
