import * as deskUI from '../packages/web/state'
import { observeVisibility } from '../packages/web/visibility'

const browserOnly = new Set(['vision', 'video'])
const headers = {
  'X-Desk-Lab': '1',
}
const options: RequestInit = {
  mode: 'same-origin',
  redirect: 'error',
  cache: 'no-store',
}
export type Experiment = 'gpu' | 'vector' | 'orbit' | 'train' | 'llm' | 'vision' | 'video'
interface Status {
  ready: boolean
  cuda: boolean
  waiting: number
  mine?: { state: 'waiting' | 'running'; position?: number; ms: number }
  gpu?: { name: string; used: number; total: number }
  active?: { id: Experiment; progress?: Progress }
}
interface Progress {
  history: unknown[]
  epochs: number
}
interface Timing {
  ms: number
  waitMs: number
  engineMs: number
  device: string
}

export function useLab(id: Experiment) {
  let statusController: AbortController | undefined
  let controller: AbortController | null,
    loading: Promise<Status | null> | null,
    token: string | null,
    disposed = false
  let visible = false
  let stopObserving: () => void
  let timer: number | undefined
  // GPU telemetry and the active job share one poll. Hiding a retained pane
  // suspends status traffic but never interrupts the user's computation.
  function schedule() {
    window.clearInterval(timer)
    if (visible && !disposed && (lab.sampling || lab.busy))
      timer = window.setInterval(() => void lab.refresh(), id === 'train' ? 400 : 1100)
  }
  const lab = deskUI.store({
    id,
    busy: false,
    progress: null as Progress | null,
    stage: null as Status['mine'] | null,
    error: '',
    status: null as Status | null,
    device: 'cpu',
    last: null as Timing | null,
    online: true,
    sampling: id === 'gpu',
    toggleSampling() {
      lab.sampling = !lab.sampling
      schedule()
      if (visible && lab.sampling) void lab.refresh()
    },
    cancel() {
      controller?.abort()
    },
    refresh(recheck = false) {
      if (loading) return loading
      if (disposed) return Promise.resolve(null)
      const current = token
      statusController = new AbortController()
      loading = fetch('/accelerator/status', {
        ...options,
        headers: {
          ...headers,
          ...(current ? { 'X-Desk-Job': current } : {}),
          ...(recheck ? { 'X-Desk-Recheck': '1' } : {}),
        },
        signal: AbortSignal.any([statusController.signal, AbortSignal.timeout(14000)]),
      })
        .then(async (response) => {
          if (!response.ok) throw Error()
          const data: Status = await response.json()
          if (disposed) return null
          const first = !lab.status || !lab.status.ready
          if (current && token === current && data.active?.progress) lab.progress = data.active.progress
          if (current && token === current) lab.stage = data.mine ?? null
          lab.status = data
          lab.online = true
          if (!data.cuda) lab.device = 'cpu'
          else if (first && !lab.busy) lab.device = 'cuda'
          return data
        })
        .catch(() => {
          if (!disposed) lab.online = false
          return null
        })
        .finally(() => {
          loading = null
        })
      return loading
    },
    async run(params = {}) {
      if (disposed || lab.busy) return null
      lab.error = ''
      lab.busy = true
      lab.progress = null
      lab.stage = null
      token = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
      schedule()
      controller = new AbortController()
      // Four execution slots in sequence (90 s each), plus upload, probing
      // and response time. Bound the wait even if the server stops responding.
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(400_000)])
      const device = lab.device
      try {
        const response = await fetch('/accelerator/run', {
          ...options,
          method: 'POST',
          signal,
          headers: {
            ...headers,
            'X-Desk-Job': token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            id,
            device,
            params,
          }),
        })
        const out = await response.json()
        signal.throwIfAborted()
        if (!response.ok || !out.result) throw Error(out.error || '计算服务返回空结果。')
        lab.last = {
          ms: out.ms,
          waitMs: out.waitMs,
          engineMs: out.engineMs,
          device,
        }
        return out.result
      } catch (error) {
        if (!disposed)
          lab.error = signal.aborted
            ? signal.reason?.name === 'TimeoutError'
              ? '等待计算结果超时。请检查任务队列，再决定是否重新运行。'
              : '本次计算已取消。'
            : error instanceof TypeError || error instanceof SyntaxError
              ? '无法连接计算服务，请检查 TokenGrove 是否正在运行。'
              : error.message
        return null
      } finally {
        token = null
        controller = null
        lab.busy = false
        schedule()
        lab.stage = null
        // A status request sent before the result may still contain the running job.
        if (!disposed && visible) {
          if (loading)
            void loading.then(() => {
              if (!disposed && visible && !lab.busy) lab.refresh()
            })
          else void lab.refresh()
        }
      }
    },
  })
  deskUI.mountEffect(() => {
    stopObserving = observeVisibility((shown) => {
      visible = shown
      schedule()
      if (shown && (lab.busy || lab.sampling || (!browserOnly.has(id) && id !== 'gpu'))) void lab.refresh()
    })
  })
  deskUI.cleanupEffect(() => {
    disposed = true
    stopObserving()
    window.clearInterval(timer)
    statusController?.abort()
    lab.cancel()
  })
  return lab
}
