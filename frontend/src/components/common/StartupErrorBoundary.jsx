import { Component, lazy, Suspense } from 'react'

class StartupErrorBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children

    return (
      <main className="grid min-h-screen place-items-center p-6 text-ink">
        <div className="card w-full max-w-md space-y-4 p-6" role="alert">
          <h1 className="text-xl font-semibold">Desktop Monitor could not load</h1>
          <p className="text-sm text-muted">Reload the page to try again.</p>
          <button
            type="button"
            className="rounded-lg border border-line px-4 py-2 font-semibold"
            onClick={() => window.location.reload()}
          >
            Reload page
          </button>
        </div>
      </main>
    )
  }
}

const App = lazy(() => import('../../App.jsx'))

export function StartupApp() {
  return (
    <StartupErrorBoundary>
      <Suspense fallback={
        <div className="grid min-h-screen place-items-center p-6 text-muted" role="status">
          Loading Desktop Monitor…
        </div>
      }>
        <App />
      </Suspense>
    </StartupErrorBoundary>
  )
}
