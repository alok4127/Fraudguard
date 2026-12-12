import {useEffect, useRef, useState} from 'react'
import {Link} from 'react-router-dom'
import {Activity, ArrowRight, ArrowUpRight, MapPin, Play, Repeat2, UserPlus} from 'lucide-react'
import {Feed, Tiles, Panel, Timeline} from './ui'
import {api, date, type Rule, type Entry} from './data'
import {useAction} from './operations'
import {savePreference, useMotion, useRefreshInterval, useTheme} from './preferences'

export function Rules({user}: {user: string}) {
  const action = useAction()
  return <Feed<{version: number; items: Rule[]; audit: Entry[]; review: number; decline: number}> path="rules">{data => <>
    <Tiles items={[
      ['Ruleset', 'v' + data.version], ['Active rules', data.items.filter(rule => rule.enabled).length],
      ['Review threshold', data.review], ['Decline threshold', data.decline],
    ]}/>
    <Panel title="Scoring rules">
      {data.items.map(rule => <form className="rule" key={rule.id + data.version} onSubmit={event => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        if (confirm('Apply this change to future assessments?')) void action.run(() => api('rules', {
          id: rule.id, version: data.version, enabled: fields.has('enabled'), weight: Number(fields.get('weight')),
        }), 'Ruleset updated.')
      }}>
        <div><strong>{rule.title}</strong><small>{rule.id}</small></div>
        <label>Weight<input name="weight" type="number" min="1" max="100" required defaultValue={rule.weight} disabled={user !== 'admin'}/></label>
        <label><input name="enabled" type="checkbox" defaultChecked={rule.enabled} disabled={user !== 'admin'}/> Enabled</label>
        {user === 'admin' && <button disabled={action.busy}>Save</button>}
      </form>)}
      <p className="form-feedback" role="status">{action.message}</p>
    </Panel>
    <Panel title="Change history">{data.audit.length ? <Timeline rows={data.audit}/> : <p className="empty">No rule changes recorded.</p>}</Panel>
  </>}</Feed>
}

const scenarios = [
  ['normal', 'Normal activity', 'Establish a routine payment history.', Play],
  ['velocity-spike', 'Velocity spike', 'Generate six payments in a short burst.', Activity],
  ['unusual-amount', 'Unusual amount', 'Compare a large payment with prior spend.', ArrowUpRight],
  ['new-beneficiary', 'New beneficiary', 'Send funds to a first-time recipient.', UserPlus],
  ['repeated-failures', 'Repeated failures', 'Retry after several issuer declines.', Repeat2],
  ['region-change', 'Region change', 'Switch device and coarse region.', MapPin],
  ['combined-risk', 'Combined risk', 'Combine a burst of payments with a new device, recipient and high amount.', Activity],
] as const

export function Simulator() {
  const [ids, setIds] = useState<string[]>([])
  const [scenario, setScenario] = useState('')
  const result = useRef<HTMLDivElement>(null)
  const action = useAction()

  useEffect(() => {
    if (ids.length) result.current?.focus()
  }, [ids])

  return <>
    <div className="scenarios">{scenarios.map(([id, title, description, Icon]) => <section className="panel scenario" key={id}>
      <Icon size={22} aria-hidden="true"/><h2>{title}</h2><p>{description}</p>
      <button type="button" disabled={action.busy} onClick={() => {
        setScenario(id)
        void action.run(async () => {
          const response = await api<{ids: string[]}>('simulator/scenarios/' + id + '/run', {})
          setIds(response.ids)
        }, 'Scenario completed.')
      }}>{action.busy && scenario === id ? 'Running…' : 'Run scenario'}<ArrowRight size={15}/></button>
    </section>)}</div>
    <p className="form-feedback" role="status">{action.message}</p>
    {ids.length > 0 && <div ref={result} tabIndex={-1}>
      <Panel title="Generated payments" extra={<small>{ids.length} payments</small>}>
        <ul className="generated-list">{ids.map(id => <li key={id}><Link to={'/transactions/' + id}>
          <span className="mono">{id}</span><ArrowUpRight size={15}/>
        </Link></li>)}</ul>
      </Panel>
    </div>}
  </>
}

export function Health() {
  return <Feed<{database: string; latency: {mean_ms: number; max_ms: number}; version: number; timestamp: number}>
    path="system-health">{data => <>
      <Tiles items={[
        ['API', 'Online'], ['Database', data.database],
        ['Mean processing', Number(data.latency.mean_ms).toFixed(1) + ' ms'],
        ['Peak processing', data.latency.max_ms + ' ms'],
      ]}/>
      <Panel title="Processing engine"><p>Deterministic rules · version {data.version}</p>
        <small>Last checked {date(data.timestamp)}</small>
      </Panel>
    </>}</Feed>
}

export function Settings({user}: {user: string}) {
  const action = useAction()
  const theme = useTheme()
  const motion = useMotion()
  const interval = useRefreshInterval()
  return <>
    <Panel title="Display preferences">
      <div className="filters">
        <label>Theme<select value={theme} onChange={event => savePreference('theme', event.target.value)}>
          <option value="light">Light</option><option value="dark">Dark</option><option value="system">System</option>
        </select></label>
        <label>Motion<select value={motion} onChange={event => savePreference('motion', event.target.value)}>
          <option value="system">Follow system</option><option value="reduced">Reduce motion</option>
        </select></label>
        <label>Refresh interval<select value={interval} onChange={event => savePreference('interval', event.target.value)}>
          {[5000, 10000, 30000].map(value => <option value={value} key={value}>{value / 1000} seconds</option>)}
        </select></label>
      </div>
    </Panel>
    {user === 'admin' && <Panel title="Clear synthetic ledger">
      <p>Clears payments, assessments and cases. Rule configuration is retained.</p>
      <form className="filters" onSubmit={event => {
        event.preventDefault()
        const confirmation = new FormData(event.currentTarget).get('confirmation')
        void action.run(() => api('simulator/reset', {confirmation}), 'Demo ledger cleared.')
      }}>
        <label>Type RESET DEMO<input name="confirmation" required pattern="RESET DEMO"/></label>
        <button disabled={action.busy}>Clear demo data</button>
      </form>
      <p className="form-feedback" role="status">{action.message}</p>
    </Panel>}
  </>
}
