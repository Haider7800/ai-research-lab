import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-sans/latin-700.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import '@fontsource/ibm-plex-mono/latin-500.css'
import '@fontsource/ibm-plex-mono/latin-600.css'
import './index.css'
import App from './App'
import { runSelfCheck } from './lib/selfcheck'

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root')

try {
  runSelfCheck()
} catch (error) {
  root.textContent = error instanceof Error ? error.message : 'Self-check failed'
  throw error
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
