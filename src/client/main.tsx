import './zodConfig'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './i18n'
import { router } from './router'
import { startSync } from './sync'
import './styles.css'

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')

// Sync with the account when signed in; a guest sends nothing.
startSync()

createRoot(root).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
