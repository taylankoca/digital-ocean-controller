import { useEffect, useState } from 'react'
import { Spinner } from './components/ui'
import { callApi } from './lib/utils'
import { LoginPage } from './pages/LoginPage'
import { ServerManagePage } from './pages/ServerManagePage'

export default function App() {
  const [loading, setLoading] = useState(true)
  const [connected, setConnected] = useState(false)

  useEffect(() => {
    void (async () => {
      try {
        const status = await callApi(window.scApi.session.status())
        setConnected(status.connected)
      } catch {
        setConnected(false)
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner label="Başlatılıyor…" />
      </div>
    )
  }

  if (!connected) {
    return <LoginPage onConnected={() => setConnected(true)} />
  }

  return <ServerManagePage onLogout={() => setConnected(false)} />
}
