import React, { Suspense, useEffect, useState } from 'react'
import ReactDOM from 'react-dom/client'
import './styles/index.css'

type WindowRouteRole = 'main' | 'mini' | 'desktop-lyrics'

function resolveHashWindowRole(hash: string): WindowRouteRole {
  const cleaned = hash.replace(/^#\/?/, '').split('?')[0].trim().toLowerCase()
  if (cleaned === 'mini') return 'mini'
  if (cleaned === 'desktop-lyrics') return 'desktop-lyrics'
  return 'main'
}

// Lazy-split views so #/mini and #/desktop-lyrics NEVER import or instantiate AudioEngine / WebGL
const MainStageApp = React.lazy(async () => {
  const mod = await import('./App')
  return { default: mod.App }
})

const MiniCapsuleView = React.lazy(async () => {
  const mod = await import('./components/companion/MiniCapsuleApp')
  return { default: mod.MiniCapsuleApp }
})

const DesktopLyricsView = React.lazy(async () => {
  const mod = await import('./components/companion/DesktopLyricsApp')
  return { default: mod.DesktopLyricsApp }
})

function syncHtmlWindowRoleAttribute(role: WindowRouteRole): void {
  document.documentElement.dataset.windowRole = role
}

const initialRole = resolveHashWindowRole(window.location.hash)
syncHtmlWindowRoleAttribute(initialRole)

const HashRootRouter: React.FC = () => {
  const [role, setRole] = useState<WindowRouteRole>(initialRole)

  useEffect(() => {
    const onHashChange = (): void => {
      const nextRole = resolveHashWindowRole(window.location.hash)
      syncHtmlWindowRoleAttribute(nextRole)
      setRole(nextRole)
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  return (
    <Suspense fallback={null}>
      {role === 'mini' ? (
        <MiniCapsuleView />
      ) : role === 'desktop-lyrics' ? (
        <DesktopLyricsView />
      ) : (
        <MainStageApp />
      )}
    </Suspense>
  )
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <HashRootRouter />
  </React.StrictMode>
)
