import {useEffect, useRef, useState, type FormEvent} from 'react'
import {createRoot} from 'react-dom/client'
import {BrowserRouter, Routes, Route, NavLink, Link, useLocation, Navigate} from 'react-router-dom'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {
  Activity, ArrowLeftRight, ArrowRight, BarChart3, ChevronRight, FlaskConical,
  FolderOpen, HeartPulse, LayoutDashboard, LogOut, Menu, Monitor, Moon, Settings2,
  SlidersHorizontal, Sun, X,
} from 'lucide-react'
import {Brand} from './ui'
import {Dashboard} from './Dashboard'
import {Transactions, PaymentDetail, Cases, CaseDetail} from './operations'
import {Rules, Simulator, Health, Settings} from './tools'
import {Analytics} from './Analytics'
import {api} from './data'
import {applyPreferences, savePreference, syncPreferences, useTheme} from './preferences'
import {StreamStatus} from './StreamStatus'
import './style.css'
import './edition.css'

const queryClient = new QueryClient({defaultOptions: {queries: {retry: 1, staleTime: 1000}}})
const sections = [
  {label: 'Operations', routes: [
    {path: 'overview', label: 'Overview', icon: LayoutDashboard},
    {path: 'transactions', label: 'Transactions', icon: ArrowLeftRight},
    {path: 'risk-monitor', label: 'Risk monitor', icon: Activity},
    {path: 'cases', label: 'Case queue', icon: FolderOpen},
  ]},
  {label: 'Configuration', routes: [
    {path: 'rules', label: 'Risk rules', icon: SlidersHorizontal},
    {path: 'analytics', label: 'Analytics', icon: BarChart3},
    {path: 'simulator', label: 'Simulator', icon: FlaskConical},
  ]},
  {label: 'Workspace', routes: [
    {path: 'system-health', label: 'System health', icon: HeartPulse},
    {path: 'settings', label: 'Settings', icon: Settings2},
  ]},
]
const themeIcons = {light: Sun, dark: Moon, system: Monitor}

function ThemeControl() {
  const theme = useTheme()
  const Icon = themeIcons[theme]
  return <label className="theme-control">
    <Icon size={15} aria-hidden="true"/>
    <select aria-label="Color theme" value={theme} onChange={event => savePreference('theme', event.target.value)}>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
      <option value="system">System</option>
    </select>
  </label>
}

function Login({done}: {done: (user: string) => void}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      const session = await api<{username: string}>('login', Object.fromEntries(fields))
      done(session.username)
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <div className="login">
    <div className="intro">
      <svg className="payment-paths" viewBox="0 0 700 280" fill="none" aria-hidden="true">
        {Array.from({length:12}, (_,i) => (
          <path key={i} d={['M-10',220+i*6,'C175',12+i*23,290,322-i*10,425,132+i*7,'S665',38+i*9,720,44+i*13].join(' ')} />
        ))}
        <g fill="currentColor">
          <circle cx="425" cy="132" r="4"/><circle cx="425" cy="181" r="3"/>
          <circle cx="425" cy="209" r="2.5"/>
        </g>
      </svg>
      <Brand/>
      <div className="login-story">
        <h1>Payment risk<br/> operations</h1>
        <p>Review flagged payments, trace the rules behind each decision and document case outcomes.</p>
        <ol className="login-workflow">
          <li>Payment ledger</li><li>Risk signals</li><li>Case review</li>
        </ol>
      </div>
      <span className="login-environment">Synthetic payment environment</span>
    </div>
    <div className="login-side">
      <div className="login-theme"><ThemeControl/></div>
      <form className="loginbox" onSubmit={signIn}>
        <h2>Sign in to FraudGuard</h2>
        <label>Username<input name="username" autoComplete="username" required/></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required/></label>
        <button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}<ArrowRight size={16}/></button>
        {error && <p role="alert">{error}</p>}
      </form>
    </div>
  </div>
}

function Workspace({user, signedOut}: {user: string; signedOut: () => void}) {
  const {pathname} = useLocation()
  const [open, setOpen] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const navToggle = useRef<HTMLButtonElement>(null)
  const sidebar = useRef<HTMLElement>(null)
  const main = useRef<HTMLElement>(null)
  const previousPath = useRef(pathname)
  const [, section = 'overview', id] = pathname.split('/')
  const route = sections.flatMap(group => group.routes).find(item => item.path === section)
  const pageTitle = route?.label ?? 'Overview'
  const title = id && section === 'cases' ? 'Case investigation'
    : id && section === 'transactions' ? 'Transaction detail'
    : section === 'overview' ? 'Risk overview' : pageTitle

  useEffect(() => {
    document.title = title + ' · FraudGuard'
    if (previousPath.current === pathname) return
    previousPath.current = pathname
    setOpen(false)
    main.current?.focus()
    window.scrollTo(0, 0)
  }, [pathname, title])

  useEffect(() => {
    if (!open) return
    const mobile = matchMedia('(max-width: 700px)')
    function closeOnResize(event: MediaQueryListEvent) {
      if (!event.matches) setOpen(false)
    }
    mobile.addEventListener('change', closeOnResize)
    sidebar.current?.querySelector<HTMLElement>('a[aria-current="page"], a')?.focus()
    return () => mobile.removeEventListener('change', closeOnResize)
  }, [open])

  function closeNavigation() {
    setOpen(false)
    navToggle.current?.focus()
  }

  async function signOut() {
    setLogoutError('')
    try {
      await api('logout', {})
      signedOut()
    } catch (failure) {
      setLogoutError((failure as Error).message)
    }
  }

  return <div className="shell" onKeyDown={event => {
    if (open && event.key === 'Escape') closeNavigation()
  }}>
    <a className="skip-link" href="#main-content">Skip to content</a>
    <aside id="workspace-nav" ref={sidebar} className={open ? 'open' : undefined} aria-label="Workspace navigation">
      <Brand/>
      <nav aria-label="Workspace">
        {sections.map(group => <div key={group.label}>
          <span className="navlabel">{group.label}</span>
          {group.routes.map(({path, label, icon: Icon}) => <NavLink key={path} to={'/' + path} onClick={() => {
            if (open && pathname === '/' + path) closeNavigation()
          }}><Icon size={17} aria-hidden="true"/>{label}</NavLink>)}
        </div>)}
      </nav>
      <div className="identity">
        <b aria-hidden="true">{user[0].toUpperCase()}</b>
        <div><strong>{user}</strong><small>{user === 'admin' ? 'Administrator' : user === 'analyst' ? 'Analyst' : 'Reviewer'}</small></div>
        <button type="button" title="Sign out" aria-label="Sign out" onClick={signOut}><LogOut size={16}/></button>
      </div>
      {logoutError && <p className="logout-error" role="alert">{logoutError}</p>}
    </aside>
    {open && <div className="nav-scrim" onClick={closeNavigation} aria-hidden="true"/>}
    <div className="body">
      <header className="top">
        <button className="menubtn" type="button" ref={navToggle} onClick={() => setOpen(!open)}
          aria-controls="workspace-nav" aria-expanded={open} aria-label={open ? 'Close navigation' : 'Open navigation'}>
          {open ? <X size={20}/> : <Menu size={20}/>}
        </button>
        <div className="breadcrumb"><span>Workspace</span><ChevronRight size={13} aria-hidden="true"/>
          {id && route ? <Link to={'/' + section}>{pageTitle}</Link> : <span>{pageTitle}</span>}
        </div>
        <div className="top-actions"><StreamStatus/><ThemeControl/></div>
      </header>
      <main id="main-content" ref={main} tabIndex={-1}>
        <div className="page" key={pathname}>
          <header className="heading">
            <h1>{title}</h1>
            {section === 'overview' && <Link className="primary" to="/simulator"><FlaskConical size={16}/> Run simulation</Link>}
          </header>
          <Routes>
            <Route path="/" element={<Navigate to="/overview" replace/>}/>
            <Route path="/overview" element={<Dashboard/>}/>
            <Route path="/transactions" element={<Transactions/>}/>
            <Route path="/transactions/:id" element={<PaymentDetail user={user}/>}/>
            <Route path="/risk-monitor" element={<Dashboard monitor/>}/>
            <Route path="/cases" element={<Cases/>}/>
            <Route path="/cases/:id" element={<CaseDetail user={user}/>}/>
            <Route path="/rules" element={<Rules user={user}/>}/>
            <Route path="/analytics" element={<Analytics/>}/>
            <Route path="/simulator" element={<Simulator/>}/>
            <Route path="/system-health" element={<Health/>}/>
            <Route path="/settings" element={<Settings user={user}/>}/>
            <Route path="*" element={<Navigate to="/overview" replace/>}/>
          </Routes>
        </div>
      </main>
    </div>
  </div>
}

function App() {
  const [user, setUser] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)

  function signedOut() {
    queryClient.clear()
    setUser(null)
    document.title = 'FraudGuard'
  }

  useEffect(() => {
    window.addEventListener('signed-out', signedOut)
    const cleanup = syncPreferences()
    return () => {
      window.removeEventListener('signed-out', signedOut)
      cleanup()
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    fetch('/api/me', {signal: controller.signal})
      .then(async response => {
        if (response.ok) setUser((await response.json()).username)
        else if (response.status !== 401) throw new Error('The service is unavailable.')
      })
      .catch(() => { if (!controller.signal.aborted) setError('The service is unavailable.') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [attempt])

  if (loading || error) return <main className="startup">
    <Brand/>
    <p role={error ? 'alert' : 'status'}>{error || 'Opening workspace…'}</p>
    {error && <button onClick={() => retry(attempt + 1)}>Try again</button>}
  </main>

  return user ? <Workspace user={user} signedOut={signedOut}/> : <Login done={setUser}/>
}

applyPreferences()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}><BrowserRouter><App/></BrowserRouter></QueryClientProvider>,
)
