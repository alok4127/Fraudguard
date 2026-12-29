import {useEffect, useRef, useState} from 'react'
import {Link} from 'react-router-dom'
import {confirmIdentity, canDecide, type Session, type Proposal} from './security'
import {Table, Feed, Tiles, Panel, Timeline} from './ui'
import {api, date, type Rule, type Entry} from './data'
import {useAction} from './operations'
import {savePreference, useMotion, useRefreshInterval, useTheme} from './preferences'

export function Rules({session}: {session: Session}) {
  const action = useAction()
  return <Feed<{version: number; items: Rule[]; proposals: Proposal[]; audit: Entry[]; review: number; decline: number}> path="rules">{data => <>
    <Tiles items={[
      ['Ruleset', 'v' + data.version], ['Active rules', data.items.filter(rule => rule.enabled).length],
      ['Review threshold', data.review], ['Decline threshold', data.decline],
    ]}/>
    <Panel title="Scoring rules">
      {data.items.map(rule => <form className="rule" key={rule.id + data.version} onSubmit={async event => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        if (await confirmIdentity(session, 'Submit rule change for independent approval', rule.title + ', weight ' + fields.get('weight') + (fields.has('enabled') ? ', enabled' : ', disabled'))) void action.run(() => api('rules', {
          id: rule.id, version: data.version, enabled: fields.has('enabled'), weight: Number(fields.get('weight')),
        }), 'Proposal submitted for independent approval.')
      }}>
        <div><strong>{rule.title}</strong><small>{rule.id}</small></div>
        <label>Weight<input name="weight" type="number" min="1" max="100" required defaultValue={rule.weight} disabled={session.role !== 'admin'}/></label>
        <label><input name="enabled" type="checkbox" defaultChecked={rule.enabled} disabled={session.role !== 'admin'}/> Enabled</label>
        {session.role === 'admin' && <button disabled={action.busy}>Propose</button>}
      </form>)}
      <p className="form-feedback" role="status">{action.message}</p>
    </Panel>
    <Panel title="Rule approvals">
      <p>A second reviewer or administrator must approve each change before it affects scoring.</p>
      {data.proposals.length ? <Table cols={['Rule','Proposed change','Proposed by','Status','Decision']} rows={data.proposals.map(p => [
        p.rule_id, (p.enabled ? 'Enabled' : 'Disabled') + ', weight ' + p.weight + ', version ' + p.base_version,
        p.proposed_by, p.status, canDecide(session,p) ? <div className="actions">{[true,false].map(approve =>
          <button key={String(approve)} disabled={action.busy} onClick={async () => {
            if (await confirmIdentity(session, approve ? 'Approve rule proposal' : 'Reject rule proposal',
              p.rule_id + ', weight ' + p.weight + (p.enabled ? ', enabled' : ', disabled') + ', proposed by ' + p.proposed_by))
              await action.run(() => api('rules/proposals/'+p.id+'/decision',{approve}), 'Decision recorded.')
          }}>{approve ? 'Approve' : 'Reject'}</button>)}</div> : p.status === 'PENDING' ? 'Awaiting another reviewer' : 'Complete'
      ])}/> : <p className="empty">No proposals yet.</p>}
    </Panel>
    <Panel title="Change history">{data.audit.length ? <Timeline rows={data.audit}/> : <p className="empty">No rule changes recorded.</p>}</Panel>
  </>}</Feed>
}

const scenarios = [
  ['normal', 'Normal activity', 'Establish a routine payment history.'],
  ['velocity-spike', 'Velocity spike', 'Generate six payments in a short burst.'],
  ['unusual-amount', 'Unusual amount', 'Compare a large payment with prior spend.'],
  ['new-beneficiary', 'New beneficiary', 'Send funds to a first-time recipient.'],
  ['repeated-failures', 'Repeated failures', 'Retry after several issuer declines.'],
  ['region-change', 'Region change', 'Switch device and coarse region.'],
  ['combined-risk', 'Combined risk', 'Combine a burst of payments with a new device, recipient and high amount.'],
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
    <p className="simulation-note">Choose a payment pattern. Each run adds synthetic payments to this ledger for review.</p>
    <div className="scenarios">{scenarios.map(([id, title, description]) =>
      <section className="scenario" key={id} aria-labelledby={'scenario-'+id}>
      <div><h2 id={'scenario-'+id}>{title}</h2><p>{description}</p></div>
      <button type="button" aria-label={'Run scenario, '+title} disabled={action.busy} onClick={() => {
        setScenario(id)
        setIds([])
        void action.run(async () => {
          const response = await api<{ids: string[]}>('simulator/scenarios/' + id + '/run', {})
          setIds(response.ids)
        }, 'Scenario completed.')
      }}>{action.busy && scenario === id ? 'Running…' : 'Run scenario'}</button>
    </section>)}</div>
    <p className="form-feedback" role="status">{action.message}</p>
    {ids.length > 0 && <div ref={result} tabIndex={-1}>
      <Panel title="Generated payments" extra={<small>{scenarios.find(([id]) => id === scenario)?.[1]} ({ids.length})</small>}>
        <ul className="generated-list">{ids.map(id => <li key={id}><Link to={'/transactions/' + id}>
          <span className="mono">{id}</span>
        </Link></li>)}</ul>
      </Panel>
    </div>}
  </>
}

export function Health({session}: {session: Session}) {
  const action = useAction()
  return <>
    <div className="health-report">
    <Feed<{api:string; database:string; writable:boolean; latency?:{mean_ms:number;max_ms:number}; version:number; timestamp:number}> path="system-health">{data => <>
      <Tiles items={[
        ['API', data.api], ['Database', data.database],
        ['Mean processing', data.latency ? Number(data.latency.mean_ms).toFixed(1)+' ms' : 'Unavailable'],
        ['Peak processing', data.latency ? data.latency.max_ms+' ms' : 'Unavailable'],
      ]}/>
      <Panel title="Processing engine">
        <p role="status">{data.writable ? 'Database writes verified on version '+data.version : 'Database writes unavailable. New operations may fail.'}</p>
        <small>Last checked {date(data.timestamp)}</small>
      </Panel>
    </>}</Feed>
    {session.role === 'admin' && <>
      <Feed<{at:number;message:string;delivery:string}[]> path="security/alerts">{alerts =>
        <Panel title="Security alerts">{alerts.length ? <Table cols={['Time','Alert','Delivery']} rows={alerts.map(a => [date(a.at),a.message,a.delivery])}/> : <p>No alerts recorded.</p>}</Panel>}
      </Feed>
      <Feed<{valid:boolean;entries:number}> path="audit/integrity">{audit =>
        <Panel title="Audit integrity"><p>{audit.valid ? 'Verified' : 'Integrity failure'} ({audit.entries} sealed entries)</p></Panel>}
      </Feed>
      <Feed<{status:string;lastSuccess:number}> path="backups/status">{backup =>
        <Panel title="Encrypted backups"><p>{backup.status} {backup.lastSuccess ? date(backup.lastSuccess) : ''}</p>
          <button disabled={action.busy} onClick={async () => {
            if (await confirmIdentity(session,'Create encrypted backup','Save a snapshot of this ledger in the configured backup directory.'))
              await action.run(() => api('backups/run',{}),'Backup complete.')
          }}>Back up now</button><p role="status">{action.message}</p>
        </Panel>}
      </Feed>
    </>}
    </div>
  </>
}

export function Settings({session}: {session: Session}) {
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
    {session.demo && session.role === 'admin' && <Panel title="Clear synthetic ledger">
      <p>Clears payments, assessments and cases. Rule configuration is retained.</p>
      <form className="filters" onSubmit={async event => {
        event.preventDefault()
        const confirmation = new FormData(event.currentTarget).get('confirmation')
        if (await confirmIdentity(session,'Clear synthetic ledger','Permanently clear demo payments, assessments and cases.')) void action.run(() => api('simulator/reset', {confirmation}), 'Demo ledger cleared.')
      }}>
        <label>Type RESET DEMO<input name="confirmation" required pattern="RESET DEMO"/></label>
        <button disabled={action.busy}>Clear demo data</button>
      </form>
      <p className="form-feedback" role="status">{action.message}</p>
    </Panel>}
  </>
}
