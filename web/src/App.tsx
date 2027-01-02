import { useCallback, useEffect, useState } from 'react'

import {
  getAppearance,
  getBootstrap,
  getSession,
  logout,
  saveAppearance,
  UnauthorizedError,
  type AppearanceData,
  type Artist,
  type Bootstrap,
  type Session,
} from './api'
import { Appearance } from './components/Appearance'
import { Catalog } from './components/Catalog'
import { GroupsArtists } from './components/GroupsArtists'
import { Login } from './components/Login'
import { Logo } from './components/Logo'
import { Menu } from './components/Menu'
import { Settings } from './components/Settings'
import { ErrorNote, Icon, Modal, Spinner, errMsg } from './components/ui'
import { applyIcon, cacheIcon, isValidIconDataUrl } from './icon'
import { applyTheme, cacheTheme, normalizeTheme } from './theme'

type Page = 'catalog' | 'people' | 'settings'

export function App() {
  const [session, setSession] = useState<Session>()
  const [sessionError, setSessionError] = useState<string>()
  const [bootstrap, setBootstrap] = useState<Bootstrap>()
  const [bootError, setBootError] = useState<string>()
  const [bootToken, setBootToken] = useState(0)
  const [page, setPage] = useState<Page>('catalog')
  const [catalogArtistFilter, setCatalogArtistFilter] = useState('')
  const [appearance, setAppearance] = useState(false)

  const loadSession = useCallback(() => {
    getSession().then(setSession, (e: unknown) => setSessionError(errMsg(e)))
  }, [])
  useEffect(loadSession, [loadSession])

  useEffect(() => {
    let live = true
    getAppearance().then(
      (data) => {
        if (!live) return
        const theme = normalizeTheme({ mode: data.mode, color: data.color })
        applyTheme(theme)
        cacheTheme(theme)
        const icon = isValidIconDataUrl(data.icon) ? data.icon : null
        applyIcon(icon)
        cacheIcon(icon)
      },
      () => {
        /* Keep cached appearance if the database is still starting up. */
      },
    )
    return () => { live = false }
  }, [])

  const toLogin = useCallback(() => {
    setSession({ login_required: true, authenticated: false })
    setBootstrap(undefined)
  }, [])

  const handleSaveAppearance = useCallback(async (data: AppearanceData) => {
    try {
      await saveAppearance(data)
    } catch (e: unknown) {
      if (e instanceof UnauthorizedError) toLogin()
      throw e
    }
  }, [toLogin])

  const refreshBootstrap = useCallback(() => setBootToken((t) => t + 1), [])

  const authed = Boolean(session && (!session.login_required || session.authenticated))

  useEffect(() => {
    if (!authed) return
    let live = true
    getBootstrap().then(
      (data) => { if (live) { setBootstrap(data); setBootError(undefined) } },
      (e: unknown) => {
        if (!live) return
        if (e instanceof UnauthorizedError) toLogin()
        else setBootError(errMsg(e))
      },
    )
    return () => { live = false }
  }, [authed, bootToken, toLogin])

  const handleArtistCreated = useCallback((artist: Artist) => {
    setBootstrap((prev) => {
      if (!prev) return prev
      if (prev.artists.some((a) => a.id === artist.id)) return prev
      const artists = [...prev.artists, artist].sort((a, b) => a.name.localeCompare(b.name))
      return { ...prev, artists }
    })
  }, [])

  async function doLogout() {
    try {
      await logout()
    } catch (e) {
      if (!(e instanceof UnauthorizedError)) console.warn('Logout failed:', errMsg(e))
    }
    toLogin()
  }

  if (sessionError) {
    return (
      <main className="page">
        <ErrorNote error={sessionError} onRetry={() => { setSessionError(undefined); loadSession() }} />
      </main>
    )
  }
  if (!session) return <main className="page"><Spinner /></main>
  if (session.login_required && !session.authenticated) {
    return <Login onDone={() => setSession({ ...session, authenticated: true })} />
  }

  return (
    <>
      <header className="topbar">
        <span className="brand">
          <Logo height={26} /> Reindex
        </span>
        <nav aria-label="Primary">
          <button type="button" aria-current={page === 'catalog' ? 'page' : undefined} onClick={() => { setCatalogArtistFilter(''); setPage('catalog') }}>
            Catalog
          </button>
          <button type="button" aria-current={page === 'people' ? 'page' : undefined} onClick={() => setPage('people')}>
            Groups &amp; Artists
          </button>
          <button type="button" aria-current={page === 'settings' ? 'page' : undefined} onClick={() => setPage('settings')}>
            Settings
          </button>
        </nav>
        <span className="row">
          {session.login_required && (
            <button type="button" className="btn ghost" onClick={() => void doLogout()}>
              <Icon name="logout" /> Logout
            </button>
          )}
          <Menu
            label="Menu"
            items={[{ label: 'Appearance', onClick: () => setAppearance(true) }]}
            footer={session.version ? `reindex v${session.version}` : undefined}
          />
        </span>
      </header>

      <main className="page wide">
        {bootError && <ErrorNote error={bootError} onRetry={refreshBootstrap} />}
        {!bootstrap && !bootError && <Spinner label="Loading catalog" />}
        {bootstrap && page === 'catalog' && (
          <Catalog
            key={`catalog-${catalogArtistFilter}`}
            bootstrap={bootstrap}
            initialArtistId={catalogArtistFilter}
            onRefreshBootstrap={refreshBootstrap}
            onArtistCreated={handleArtistCreated}
            onUnauthorized={toLogin}
          />
        )}
        {bootstrap && page === 'people' && (
          <GroupsArtists
            bootstrap={bootstrap}
            onRefresh={refreshBootstrap}
            onUnauthorized={toLogin}
            onViewArtistMedia={(aid) => {
              setCatalogArtistFilter(String(aid))
              setPage('catalog')
            }}
          />
        )}
        {bootstrap && page === 'settings' && (
          <Settings
            bootstrap={bootstrap}
            onRefresh={refreshBootstrap}
          />
        )}
      </main>

      {appearance && (
        <Modal title="Appearance" onClose={() => setAppearance(false)}>
          <Appearance onSave={handleSaveAppearance} />
        </Modal>
      )}
    </>
  )
}
