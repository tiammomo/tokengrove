import React from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as Tooltip from '@radix-ui/react-tooltip'
import './utilities.css'

// A tab owns its cache. User actions are never retried on focus or reconnect.
export const queries = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false },
    mutations: { retry: false },
  },
})
class ErrorBoundary extends React.Component<React.PropsWithChildren, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <section role="alert" className="mx-auto max-w-lg p-6">
        <h2>工作台暂时无法显示</h2>
        <p>刷新前请确认，本页未保存的草稿可能丢失。</p>
        <button className="btn primary" onClick={() => location.reload()}>
          重新加载页面
        </button>
      </section>
    ) : (
      this.props.children
    )
  }
}
export function startDesk(App: React.ComponentType) {
  const el = document.getElementById('app')
  if (!el) throw Error('未找到工作台入口')
  const root = createRoot(el)
  flushSync(() =>
    root.render(
      <ErrorBoundary>
        <QueryClientProvider client={queries}>
          <Tooltip.Provider delayDuration={450}>
            <App />
          </Tooltip.Provider>
        </QueryClientProvider>
      </ErrorBoundary>,
    ),
  )
}
