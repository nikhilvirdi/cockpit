import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { applyTheme, getStoredTheme } from './theme'
import ViewBoundary from './components/ViewBoundary'

applyTheme(getStoredTheme())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ViewBoundary message="Cockpit could not render." onReload={() => window.location.reload()}>
      <App />
    </ViewBoundary>
  </StrictMode>,
)
