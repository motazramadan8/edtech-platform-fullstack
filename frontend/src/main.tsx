import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import { store } from '@/store'
import { ThemeProvider } from '@/context/ThemeContext'
import './index.css'
import '@/i18n'
import App from './App.tsx'
import { startErrorReporting } from '@/lib/errorReporting'
import { installChunkReload } from '@/lib/chunkReload'

// Lazy page chunks: a tab older than the last deploy reloads once instead of going blank (lib/chunkReload.ts).
installChunkReload()

createRoot(document.getElementById('root')!).render(
  <Provider store={store}>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </Provider>,
)

// Off unless the build has a DSN (docs/ERROR_MONITORING.md); after the first render, off the critical path.
startErrorReporting()
