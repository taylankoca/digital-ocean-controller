import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { callApi } from '../lib/utils'

interface AuthState {
  loading: boolean
  connected: boolean
  account: Record<string, unknown> | null
  error: string | null
  refresh: () => Promise<void>
  login: (token: string) => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [connected, setConnected] = useState(false)
  const [account, setAccount] = useState<Record<string, unknown> | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await callApi(window.doApi.auth.status())
      setConnected(!!data.connected)
      setAccount((data.account as Record<string, unknown>) || null)
    } catch (e) {
      setConnected(false)
      setAccount(null)
      setError(e instanceof Error ? e.message : 'Bağlantı hatası')
    } finally {
      setLoading(false)
    }
  }, [])

  const login = useCallback(async (token: string) => {
    setError(null)
    const data = await callApi(window.doApi.auth.setToken(token))
    setConnected(!!data.connected)
    setAccount((data.account as Record<string, unknown>) || null)
  }, [])

  const logout = useCallback(async () => {
    await window.doApi.auth.clear()
    setConnected(false)
    setAccount(null)
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const value = useMemo(
    () => ({ loading, connected, account, error, refresh, login, logout }),
    [loading, connected, account, error, refresh, login, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth AuthProvider içinde kullanılmalı')
  return ctx
}
