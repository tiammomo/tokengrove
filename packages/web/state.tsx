import React, {
  createContext,
  useContext,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { computed, configure, observable, reaction, runInAction, untracked, toJS } from 'mobx'
import { observer } from 'mobx-react-lite'
import { createPortal, flushSync } from 'react-dom'

configure({ enforceActions: 'never' })
export type Input = Record<string, any>
type Cell<T = any> = { value: T }
type Effect = () => void
type Scope = {
  mount: Effect[]
  dispose: Effect[]
  update: Effect[]
  before: Effect[]
  hide: Effect[]
  show: Effect[]
  cleanups: Effect[]
  public?: Input
}
let current: Scope | undefined
function scope() {
  if (!current) throw Error('A Desk model must belong to a mounted view')
  return current
}
// Keep DOM handles, editor instances and external libraries outside the observable graph.
export function cell<T = any>(value?: T): Cell {
  return observable.object({ value })
}
export function handle<T = any>(value?: T): Cell {
  return observable.object({ value }, {}, { deep: false })
}
export function derive(fn: any): Cell {
  const read = computed<any>(() => (typeof fn === 'function' ? fn() : fn.get()))
  return {
    get value() {
      return read.get()
    },
    set value(v) {
      fn.set(v)
    },
  }
}
const models = new WeakSet<object>()
export function store<T extends object>(v: T): T {
  const model = observable(v)
  models.add(model)
  return model
}
export function read(v: any): any {
  return v != null && typeof v === 'object' && 'value' in v ? v.value : v
}
export const mountEffect = (fn: Effect) => scope().mount.push(fn)
export const cleanupEffect = (fn: Effect) => scope().dispose.push(fn)
export const afterCommit = (fn: Effect) => scope().update.push(fn)
export const beforeCommit = (fn: Effect) => scope().before.push(fn)
export const whenHidden = (fn: Effect) => scope().hide.push(fn)
export const whenShown = (fn: Effect) => scope().show.push(fn)
export const publish = (api: Input) => {
  scope().public = api
}
export const viewOnly = (v: Cell) => ({
  get value() {
    return v.value
  },
})
export function afterPaint<T>(fn?: () => T): Promise<T | undefined> {
  return new Promise<void>((resolve) =>
    queueMicrotask(() => {
      flushSync(() => {})
      resolve()
    }),
  ).then(() => fn?.())
}
export function track(
  source: any,
  fn: (value: any, old: any, cleanup: (f: Effect) => void) => void,
  opts: Input = {},
) {
  const list = Array.isArray(source)
  let clear: Effect | undefined
  const pick = (s: any) => (typeof s === 'function' ? s() : models.has(s) ? s : s.value)
  const get = () => (list ? source.map(pick) : pick(source))
  const dispose = reaction(
    () => {
      const val = get()
      if (opts.deep || models.has(source) || (list && source.some((s) => models.has(s)))) {
        if (list) val.forEach((v: any) => toJS(v))
        else toJS(val)
        return { val }
      }
      return val
    },
    (next, old) => {
      clear?.()
      clear = undefined
      const deep = opts.deep || models.has(source) || (list && source.some((s) => models.has(s)))
      fn(deep ? next.val : next, deep ? old?.val : old, (fn) => {
        clear = fn
      })
    },
    {
      fireImmediately: !!opts.immediate,
      equals:
        list && !opts.deep && !source.some((s) => models.has(s))
          ? (a: any[], b: any[]) => a?.length === b?.length && a.every((v, i) => Object.is(v, b[i]))
          : Object.is,
      scheduler: opts.flush === 'sync' ? undefined : queueMicrotask,
    },
  )
  scope().cleanups.push(() => {
    dispose()
    clear?.()
  })
  return dispose
}
export function binding(input: Input, name: string): Cell {
  return {
    get value() {
      return input[name]
    },
    set value(v) {
      input['onUpdate' + name[0].toUpperCase() + name.slice(1)]?.(v)
    },
  }
}
export const eventName = (name: string) =>
  'on' +
  name
    .split(/[:-]/)
    .map((k) => k.charAt(0).toUpperCase() + k.slice(1))
    .join('')
const Visibility = createContext(true)
type Model = (input: Input, send: (name: string, ...args: any[]) => void) => () => React.ReactNode
// One controller per React key. Parent props are shallow. Data models own
// nested state, so replacing a tab never copies a terminal or a DOM handle.
export function view(label: string, setup: Model, defaults: () => Input = () => ({})): React.FC<Input> {
  const View = observer(function DeskView(attrs: Input) {
    const visible = useContext(Visibility)
    const [instance] = useState(() =>
      untracked(() => {
        const base = defaults()
        const props = observable.object({ ...base, ...attrs }, {}, { deep: false })
        const owner: Scope = {
          mount: [],
          dispose: [],
          update: [],
          before: [],
          hide: [],
          show: [],
          cleanups: [],
        }
        const prev = current
        current = owner
        try {
          const send = (name: string, ...args: any[]) => props[eventName(name)]?.(...args)
          return { owner, base, props, render: setup(props, send) }
        } finally {
          current = prev
        }
      }),
    )
    const { owner, props, render, base } = instance
    const active = useRef(false)
    const last = useRef(attrs)
    if (last.current !== attrs) {
      const prev = last.current
      last.current = attrs
      runInAction(() => {
        for (const k of Object.keys(prev)) if (!(k in attrs)) props[k] = base[k]
        for (const k of Object.keys(attrs)) if (!Object.is(prev[k], attrs[k])) props[k] = attrs[k]
      })
    }
    if (active.current) untracked(() => owner.before.forEach((fn) => fn()))
    useImperativeHandle(attrs.ref, () => owner.public, [owner])
    useLayoutEffect(() => {
      owner.mount.forEach((fn) => fn())
      return () => {
        owner.cleanups.forEach((fn) => fn())
        owner.dispose.forEach((fn) => fn())
      }
    }, [owner])
    useLayoutEffect(() => {
      ;(visible ? owner.show : owner.hide).forEach((fn) => fn())
    }, [visible, owner])
    useLayoutEffect(() => {
      if (active.current) owner.update.forEach((fn) => fn())
      active.current = true
    })
    return render()
  })
  View.displayName = label
  return View
}
// These panels have no placeholder to keep visible. Render when the import
// resolves so nested tools don't wait through a series of empty fallbacks.
export function lazyView(load: () => Promise<any>) {
  type Content = { default: React.ComponentType<Input> }
  let request: Promise<Content> | undefined
  let loaded: Content | undefined
  return function AsyncPanel(props: Input) {
    const [content, show] = useState(() => loaded)
    const [failure, fail] = useState<Error>()
    useLayoutEffect(() => {
      if (content) return
      let active = true
      request ??= load()
      request.then(
        (module) => {
          loaded = module
          if (active) show(module)
        },
        (error) => {
          if (active) fail(error instanceof Error ? error : new Error('无法加载工具'))
        },
      )
      return () => {
        active = false
      }
    }, [content])
    if (failure) throw failure
    const Component = content?.default
    return Component ? <Component {...props} /> : null
  }
}
export function CachedTabs({ children }: { children: React.ReactElement }) {
  const items = useRef(new Map<React.Key, { host: HTMLDivElement; node: React.ReactElement }>())
  const anchor = useRef<HTMLSpanElement>(null)
  const key = children.key ?? 'default'
  let item = items.current.get(key)
  if (!item) {
    const host = document.createElement('div')
    host.style.display = 'contents'
    item = { host, node: children }
    items.current.set(key, item)
  }
  item.node = children
  const { host } = item
  useLayoutEffect(() => {
    anchor.current?.before(host)
    return () => host.remove()
  }, [host])
  return (
    <>
      <span ref={anchor} hidden />
      {[...items.current].map(([id, { node, host }]) => (
        <Visibility.Provider key={id} value={key === id}>
          {createPortal(node, host)}
        </Visibility.Provider>
      ))}
    </>
  )
}
export function invoke(handler: (e: any) => unknown, e: any) {
  return handler(e)
}
export const portal = (children: React.ReactNode) => createPortal(children, document.body)
export function entries(value: any): [any, any, number][] {
  if (typeof value === 'number') return Array.from({ length: value }, (_, i) => [i + 1, i, i])
  if (!value) return []
  if (value[Symbol.iterator]) return Array.from(value, (x, i) => [x, i, i])
  return Object.keys(value).map((k, i) => [value[k], k, i])
}
export function classes(...values: any[]): string {
  return values
    .filter(Boolean)
    .map((v) =>
      typeof v === 'string'
        ? v
        : Array.isArray(v)
          ? classes(...v)
          : Object.keys(v)
              .filter((k) => v[k])
              .join(' '),
    )
    .join(' ')
}
export function styles(...values: any[]): React.CSSProperties {
  const out: Input = {}
  for (const v of values.flat(Infinity)) {
    if (!v) continue
    if (typeof v === 'string') {
      for (const item of v.split(';')) {
        const i = item.indexOf(':')
        if (i > 0)
          out[
            item
              .slice(0, i)
              .trim()
              .replace(/-([a-z])/g, (_, s) => s.toUpperCase())
          ] = item.slice(i + 1).trim()
      }
    } else Object.assign(out, v)
  }
  return out
}
export const numberInput = (s: string): number => (s.trim() !== '' && Number.isFinite(+s) ? +s : NaN)
export function checked(list: any, item: any, on: boolean) {
  if (Array.isArray(list)) return on ? [...list, item] : list.filter((v) => v !== item)
  if (list instanceof Set) {
    const result = new Set(list)
    if (on) result.add(item)
    else result.delete(item)
    return result
  }
  return on
}
export const contains = (list: any, item: any) =>
  Array.isArray(list) ? list.includes(item) : (list?.has?.(item) ?? !!list)
export function attach(target: Cell) {
  if (!refs.has(target))
    refs.set(target, (n: any) => {
      target.value = n
    })
  return refs.get(target)
}
const refs = new WeakMap<Cell, (el: any) => void>()
export const text = (x: any) => (x == null ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x))
export function attributeProps(p: Input) {
  const attrs: Input = {}
  for (const key of Object.keys(p))
    if (key === 'style' || key.startsWith('data-') || key.startsWith('aria-')) attrs[key] = p[key]
  return attrs
}
export function Dynamic({ as: View, ...props }: Input) {
  return View ? <View {...props} /> : null
}
export function Portal({ children }: React.PropsWithChildren) {
  return createPortal(children, document.body)
}
export const noop = () => {}
