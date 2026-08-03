import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import { Layout } from './components/Layout'
import { Spinner } from './components/ui'
import { LoginPage } from './pages/LoginPage'
import { DashboardPage } from './pages/DashboardPage'
import { DropletsPage } from './pages/DropletsPage'
import { DropletDetailPage } from './pages/DropletDetailPage'
import { CreateDropletPage } from './pages/CreateDropletPage'
import { AppsPage } from './pages/AppsPage'
import { CreateAppPage } from './pages/CreateAppPage'
import { AppDetailPage } from './pages/AppDetailPage'
import { SnapshotsPage } from './pages/SnapshotsPage'
import { SshKeysPage } from './pages/SshKeysPage'
import { DomainsPage } from './pages/DomainsPage'
import { PresetsPage } from './pages/PresetsPage'
import { SettingsPage } from './pages/SettingsPage'
import { ServerManagePage } from './pages/ServerManagePage'

function AppRoutes() {
  const { loading, connected } = useAuth()

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner label="Başlatılıyor…" />
      </div>
    )
  }

  if (!connected) {
    return <LoginPage />
  }

  return (
    <Layout>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/droplets" element={<DropletsPage />} />
        <Route path="/droplets/:id" element={<DropletDetailPage />} />
        <Route path="/droplets/:id/server" element={<ServerManagePage />} />
        <Route path="/apps" element={<AppsPage />} />
        <Route path="/apps/new" element={<CreateAppPage />} />
        <Route path="/apps/:id" element={<AppDetailPage />} />
        <Route path="/create" element={<CreateDropletPage />} />
        <Route path="/snapshots" element={<SnapshotsPage />} />
        <Route path="/ssh-keys" element={<SshKeysPage />} />
        <Route path="/domains" element={<DomainsPage />} />
        <Route path="/presets" element={<PresetsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  )
}

export default function App() {
  return (
    <HashRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </HashRouter>
  )
}
