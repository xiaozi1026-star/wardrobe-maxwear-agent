import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'

if ('serviceWorker' in navigator) {
  const updating = Boolean(navigator.serviceWorker.controller)
  let refreshing = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!updating || refreshing) return
    refreshing = true
    window.location.reload()
  })
  navigator.serviceWorker
    .getRegistration('/')
    .then((reg) => reg?.update())
    .catch(() => {})
}

const root = document.getElementById('root')
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
