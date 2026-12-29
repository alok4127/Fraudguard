import './navigationMotion'
import {useEffect, useRef, useState, type FormEvent} from 'react'
import {createRoot} from 'react-dom/client'
import {BrowserRouter, Routes, Route, NavLink, Link, useLocation, Navigate} from 'react-router-dom'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {
  ChevronLeft as RailChevron, Activity, ArrowLeftRight, BarChart3, FlaskConical,
  FolderOpen, HeartPulse, LayoutDashboard, LogOut, Menu, Monitor, Moon, Settings2,
  SlidersHorizontal, Sun, X, LockKeyhole, Eye, EyeOff,
} from 'lucide-react'
import {Brand} from './ui'
import {Dashboard} from './Dashboard'
import {Transactions, PaymentDetail, Cases, CaseDetail} from './operations'
import {Rules, Simulator, Health, Settings} from './tools'
import {Analytics} from './Analytics'
import type {Session} from './security'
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

function Login({done}: {done: (user: Session) => void}) {
  const [error, setError] = useState('')
  const [visible, reveal] = useState(false)
  const [mode, setMode] = useState<{demo:boolean;localDemoLogin:boolean}>()
  useEffect(() => {
    api<{demo:boolean;localDemoLogin:boolean}>('ready').then(setMode).catch(() => setError('Service unavailable. Check the server and retry.'))
  }, [])
  const [busy, setBusy] = useState(false)

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      const session = await api<Session>('login', Object.fromEntries(fields))
      done(session)
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <main className="login">
    <div className="intro">
      <Brand/>
      <div className="login-story">
        <h1>Payment risk <br/><em>operations</em></h1>
        <p>Trace a flagged payment from the first risk signal to the final case decision.</p>
        <svg className="paths" viewBox="0 0 560 168" fill="none" aria-hidden="true">
          {Array.from({length: 9}, (_,i) => <path key={i} stroke={i===4 ? 'var(--rail-accent)' : 'var(--rail-line)'} strokeWidth={i===4?2:1}
            d={`M0 ${12+18*i} H84 C148 ${12+18*i} 132 84 202 84 H238 C296 84 276 ${12+18*i} 340 ${12+18*i} H560`}/>)}
          {[[48,30],[72,138],[208,84],[360,12],[460,120],[508,48],[420,84],[532,156]].map(([x,y],i) =>
            <g key={i} transform={`translate(${x} ${y})`}><circle r={i===2?19:6} stroke="var(--rail-accent)" fill="var(--rail)"/>
              {i===2 ? <path d="M-10 0h5l3 -7 5 14 3 -7h5" stroke="var(--rail-ink)" strokeWidth="2"/> : <circle r="2.5" fill="var(--rail-muted)"/>}</g>)}
        </svg>
      </div>
      <span className="login-environment">{mode?.demo ? 'Synthetic payment environment' : 'Payment operations'}</span>
    </div>
    <div className="login-side">
      <div className="login-theme"><ThemeControl/></div>
      <form className="loginbox" onSubmit={signIn}>
        <div><LockKeyhole size={20} aria-hidden="true"/><h2>Sign in to FraudGuard</h2><p>Access your investigation workspace.</p></div>
        <label>Username<input name="username" autoComplete="username" required/></label>
        <div className="password"><label>Password<input name="password" type={visible?'text':'password'} autoComplete="current-password" required/></label>
          <button type="button" aria-label={visible?'Hide password':'Show password'} onClick={()=>reveal(!visible)}>{visible?<EyeOff size={18}/>:<Eye size={18}/>}</button></div>
        <label>Authenticator code{!mode?.localDemoLogin && ' (if enabled)'}<input name="otp" inputMode={mode?.localDemoLogin ? 'text' : 'numeric'} autoComplete="one-time-code" maxLength={6}/></label>
        {mode?.demo && mode.localDemoLogin && <small className="demo-help"><FlaskConical size={17}/><span>Local demo only. Enter <strong>admin</strong> in all three fields for administrator access.</span></small>}
        <button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        {error && <p role="alert">{error}</p>}
      </form>
    </div>
  </main>
}

function Workspace({session, signedOut}: {session: Session; signedOut: () => void}) {
  const {username: user, role, demo} = session
  const {pathname} = useLocation()
  const [open, setOpen] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const navToggle = useRef<HTMLButtonElement>(null)
  const [railCompact, setRailCompact] = useState(() => {
    try { return localStorage.getItem('fraudguard.rail') === 'compact' } catch { return false }
  })
  const railName = railCompact ? 'Expand sidebar' : 'Collapse sidebar'
  function changeRail() {
    setRailCompact(!railCompact)
    try { localStorage.setItem('fraudguard.rail', railCompact ? 'expanded' : 'compact') } catch { /* Session only */ }
  }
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
    const target = main.current?.querySelector('h1') ?? main.current
    target?.focus({preventScroll:true})
    window.scrollTo(0, 0)
  }, [pathname, title])

  useEffect(() => {
    if (!open) return
    const mobile = matchMedia('(max-width: 860px)')
    function closeOnResize(event: MediaQueryListEvent) {
      if (!event.matches) setOpen(false)
    }
    mobile.addEventListener('change', closeOnResize)
    sidebar.current?.querySelector<HTMLElement>('a[aria-current="page"]')?.focus()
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

  return <div className="shell" data-compact={railCompact} onKeyDown={event => {
    if (open && event.key === 'Tab') {
      const controls = [navToggle.current!, ...Array.from(sidebar.current!.querySelectorAll<HTMLElement>('a,button:not(.railToggle)'))]
      const index = controls.indexOf(document.activeElement as HTMLElement)
      event.preventDefault()
      controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length].focus()
    }
    if (open && event.key === 'Escape') closeNavigation()
  }}>
    <a className="skip-link" href="#main-content">Skip to content</a>
    <aside id="workspace-nav" ref={sidebar} className={open ? 'open' : undefined} aria-label="Workspace navigation">
      <Brand/>
      <button type="button" className="railToggle" onClick={changeRail} aria-expanded={!railCompact}
          aria-label={railName} title={railName}><RailChevron size={18} aria-hidden="true"/></button>
      <nav aria-label="Workspace">
        {sections.map(group => <div key={group.label}>
          <span className="navlabel">{group.label}</span>
          {group.routes.filter(item => demo || item.path !== "simulator").map(({path, label, icon: Icon}) => <NavLink title={label} aria-label={label} key={path} to={'/' + path} onClick={() => {
            if (open && pathname === '/' + path) closeNavigation()
          }}><Icon size={17} aria-hidden="true"/>{label}</NavLink>)}
        </div>)}
      </nav>
      <div className="identity">
        <b aria-hidden="true">{user[0].toUpperCase()}</b>
        <div><strong>{user}</strong><small>{role === 'admin' ? 'Administrator' : role === 'analyst' ? 'Analyst' : 'Reviewer'}</small></div>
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
        <div className="breadcrumb">
          {id && route ? <Link to={'/' + section}>Back to {pageTitle.toLowerCase()}</Link> :
            <span>{sections.find(group => group.routes.some(item => item.path === section))?.label}</span>}
        </div>
        <div className="top-actions">{demo && <span className="synthetic"><FlaskConical size={14}/>Synthetic data</span>}<Link to="/system-health"><StreamStatus/></Link><ThemeControl/></div>
      </header>
      <main id="main-content" ref={main} tabIndex={-1}>
        <div className="page" key={pathname}>
          <header className="heading">
            <h1 tabIndex={-1}>{title}</h1>
            {section === 'overview' && (
              <div className="review-actions">
                <Link className="primary review-high" to="/transactions?riskBand=HIGH&sort=risk">
                  Review high-risk payments
                </Link>
                {demo && <Link className="primary run-demo" to="/simulator"><FlaskConical size={16} aria-hidden="true"/> Run simulation</Link>}
              </div>
            )}
          </header>
          <Routes>
            <Route path="/" element={<Navigate to="/overview" replace/>}/>
            <Route path="/overview" element={<Dashboard/>}/>
            <Route path="/transactions" element={<Transactions/>}/>
            <Route path="/transactions/:id" element={<PaymentDetail session={session}/>}/>
            <Route path="/risk-monitor" element={<Dashboard monitor/>}/>
            <Route path="/cases" element={<Cases/>}/>
            <Route path="/cases/:id" element={<CaseDetail session={session}/>}/>
            <Route path="/rules" element={<Rules session={session}/>}/>
            <Route path="/analytics" element={<Analytics/>}/>
            <Route path="/simulator" element={demo ? <Simulator/> : <Navigate to="/overview" replace/>}/>
            <Route path="/system-health" element={<Health session={session}/>}/>
            <Route path="/settings" element={<Settings session={session}/>}/>
            <Route path="*" element={<Navigate to="/overview" replace/>}/>
          </Routes>
        </div>
      </main>
    </div>
  </div>
}

function App() {
  const [user, setUser] = useState<Session | null>(null)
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
    fetch('/api/session', {signal: controller.signal, cache: 'no-store'})
      .then(async response => {
        if (response.status === 204) return
        if (response.ok) setUser(await response.json())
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

  return user ? <Workspace session={user} signedOut={signedOut}/> : <Login done={setUser}/>
}

applyPreferences()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}><BrowserRouter><App/></BrowserRouter></QueryClientProvider>,
)
