import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { StartupApp } from './components/common/StartupErrorBoundary.jsx'
import './index.css'

const rootElement = document.getElementById('root')

if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <StartupApp />
    </StrictMode>,
  )
} else {
  console.error('Desktop Monitor could not find its root element.')
}
