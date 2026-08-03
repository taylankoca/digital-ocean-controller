import { NavLink } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

const links = [
  { to: '/', label: 'Özet', end: true },
  { to: '/droplets', label: 'Dropletler' },
  { to: '/apps', label: 'App Platform' },
  { to: '/create', label: 'Oluştur' },
  { to: '/snapshots', label: 'Snapshotlar' },
  { to: '/ssh-keys', label: 'SSH Keys' },
  { to: '/domains', label: 'Domainler' },
  { to: '/presets', label: 'Presetler' },
  { to: '/settings', label: 'Ayarlar' },
]

export function Layout({ children }: { children: React.ReactNode }) {
  const { account, logout } = useAuth()
  const email =
    typeof account?.email === 'string' ? account.email : 'Bağlı hesap'

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-56 shrink-0 flex-col border-r border-white/10 bg-gradient-to-b from-do-dark to-do-navy">
        <div className="border-b border-white/10 px-4 py-5">
          <div className="text-[10px] uppercase tracking-[0.2em] text-do-teal">
            DigitalOcean
          </div>
          <div className="mt-1 font-display text-lg font-semibold tracking-tight text-white">
            Controller
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5 p-2">
          {links.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end={l.end}
              className={({ isActive }) =>
                `rounded-md px-3 py-2 text-sm transition ${
                  isActive
                    ? 'bg-do-blue/25 text-white'
                    : 'text-white/70 hover:bg-white/5 hover:text-white'
                }`
              }
            >
              {l.label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-white/10 p-3">
          <div className="truncate text-xs text-white/50">{email}</div>
          <button
            type="button"
            onClick={() => void logout()}
            className="mt-2 text-xs text-do-coral hover:underline"
          >
            Çıkış / Token sil
          </button>
        </div>
      </aside>
      <main className="min-h-0 min-w-0 flex-1 overflow-auto bg-[radial-gradient(ellipse_at_top,_#0a3a6e_0%,_#031b4e_55%)]">
        <div className="mx-auto max-w-6xl p-6">{children}</div>
      </main>
    </div>
  )
}
