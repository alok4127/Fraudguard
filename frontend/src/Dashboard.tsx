import {useState, type KeyboardEvent} from 'react'
import {Link} from 'react-router-dom'
import {Clock3, FolderOpen, ShieldAlert, UserRound, ArrowLeftRight, ChevronRight} from 'lucide-react'
import {Feed, Panel, Score, Table, Tag} from './ui'
import {type Overview, type Payment, fmt, pct, cash, date} from './data'

function Selector({options, selected, choose, label}: {
  options: string[]; selected: number; choose: (index: number) => void; label: string
}) {
  return <div className="selector" role="group" aria-label={label}>
    {options.map((name, index) => <button type="button" key={name} aria-pressed={selected === index}
      onClick={() => choose(index)}>{name}</button>)}
  </div>
}

export const activityPeriods = [
  {label: '5m', buckets: 30, interval: 10_000, resolution: '10 sec per bar'},
  {label: '6h', buckets: 6, interval: 3_600_000, resolution: '1 hour per bar'},
  {label: '12h', buckets: 12, interval: 3_600_000, resolution: '1 hour per bar'},
  {label: '24h', buckets: 24, interval: 3_600_000, resolution: '1 hour per bar'},
]
const clock = new Intl.DateTimeFormat(undefined, {hour: '2-digit', minute: '2-digit', hourCycle: 'h23'})
const seconds = new Intl.DateTimeFormat(undefined, {hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'})

export function activityPoints(data: Overview, period: number) {
  const {interval, buckets} = activityPeriods[period]
  const history = period === 0
    ? new Map(data.recent.map(item => [Number(item.bucket), item]))
    : new Map(data.trends.map(item => [Number(item.hour), item]))
  const end = Math.floor(data.asOf / interval)
  return Array.from({length: buckets}, (_, index) => {
    const bucket = end - buckets + 1 + index
    const item = history.get(bucket)
    const time = bucket * interval
    const total = item?.total ?? 0
    const flagged = item?.flagged ?? 0
    return {
      bucket, time, total, flagged,
      label: (period === 0 ? seconds : clock).format(time)
        + ', ' + total.toLocaleString() + (total === 1 ? ' payment' : ' payments')
        + ', ' + flagged.toLocaleString() + ' flagged',
    }
  })
}

function moveFocus(event: KeyboardEvent<HTMLButtonElement>) {
  const button = event.currentTarget
  const target = {
    ArrowLeft: button.previousElementSibling,
    ArrowRight: button.nextElementSibling,
    Home: button.parentElement?.firstElementChild,
    End: button.parentElement?.lastElementChild,
  }[event.key]
  if (target instanceof HTMLElement) {
    event.preventDefault()
    target.focus()
  }
}

export function widerPeriod(data: Overview, current: number) {
  return activityPeriods.findIndex((_, i) => i > current && activityPoints(data,i).some(point => point.total > 0))
}

function Activity({data}: {data: Overview}) {
  const recorded = document.documentElement.hasAttribute('data-portfolio-demo')
  const lastRecorded = recorded ? data.latest[0]?.created_at : undefined
  const snapshot = lastRecorded ? {...data, asOf: lastRecorded} : data
  const [period, setPeriod] = useState(3)
  const [selected, select] = useState<number>()
  const [focused, focus] = useState<number>()
  const [hovered, hover] = useState<number>()
  const points = activityPoints(snapshot, period)
  const max = Math.max(4, Math.ceil(Math.max(...points.map(point => point.total)) / 4) * 4)
  const latest = points[points.length - 1]
  const lastPayment = [...points].reverse().find(point => point.total > 0)
  const wider = lastPayment ? -1 : widerPeriod(snapshot, period)
  const active = points.find(point => point.bucket === (hovered ?? focused ?? selected))
  const current = active ?? lastPayment ?? latest
  const tabStop = points.find(point => point.bucket === (focused ?? selected)) ?? current
  const ticks = Array.from({length: 5}, (_, index) => points[Math.round(index * (points.length - 1) / 4)])

  function choose(index: number) {
    setPeriod(index)
    select(undefined)
    focus(undefined)
    hover(undefined)
  }

  return <Panel title="Transaction activity" extra={<Selector label="Chart period"
    options={activityPeriods.map(item => item.label)} selected={period} choose={choose}/>}>
    {lastRecorded && <small>Recorded window ending {date(lastRecorded)}</small>}
    <div className="chartkey">
      <span>Allowed</span><span>Flagged</span><small>{activityPeriods[period].resolution}</small>
    </div>
    {!lastPayment ? <div className="no-activity">
      <strong>No payments in this range</strong>
      {data.counts.total > 0 ? <>
        {data.latest[0] && <small>Last payment on {date(data.latest[0].created_at)}</small>}
        {wider >= 0 ? <button onClick={()=>choose(wider)}>Show {activityPeriods[wider].label}</button> : <Link to="/transactions">Browse older payments</Link>}
      </> : <small>Waiting for the first payment.</small>}
    </div> : <><div className="activity-chart">
      <div className="scale" aria-hidden="true">{[4, 3, 2, 1, 0].map(level => <span key={level}>{(level * max / 4).toLocaleString()}</span>)}</div>
      <div key={period} className="columns" role="group" aria-label="Payment activity by time" onMouseLeave={() => hover(undefined)}>
        {points.map((point,i) => <button type="button" key={point.bucket} className="bar" style={{animationDelay:Math.min(i*18,480)+"ms"}} title={point.label}
          aria-label={point.label} aria-pressed={selected === point.bucket}
          tabIndex={tabStop.bucket === point.bucket ? 0 : -1}
          onFocus={() => focus(point.bucket)} onBlur={() => focus(undefined)}
          onMouseEnter={() => hover(point.bucket)}
          onClick={() => select(selected === point.bucket ? undefined : point.bucket)}
          onKeyDown={moveFocus}>
          <i className="bar-flagged" style={{height: point.flagged * 100 / max + '%'}}/>
          <i className="bar-allowed" style={{height: (point.total - point.flagged) * 100 / max + '%'}}/>
        </button>)}
      </div>
      <div className="chart-axis" aria-hidden="true">{ticks.map((point, index) => <span key={point.bucket}
        className={index % 2 ? 'secondary-tick' : undefined}>{clock.format(point.time)}</span>)}</div>
    </div>
    <output className="readout" aria-live="off"><Clock3 size={14} aria-hidden="true"/>
      {active || lastPayment ? current.label : 'No payments in this range'}
    </output>
    <details><summary>Activity data</summary><Table cols={['Interval start','Allowed','Flagged']} rows={points.map(p=>[new Date(p.time).toLocaleTimeString(),p.total-p.flagged,p.flagged])}/></details></>}
  </Panel>
}

function Distribution({data}: {data: Overview}) {
  const [preview, inspect] = useState<string | null>(null)
  const total = data.counts.total
  const bands = ['LOW', 'ELEVATED', 'HIGH'].map(band => ({
    band, count: data.bands.find(item => item.band === band)?.n ?? 0,
  }))
  const active = bands.find(item => item.band === preview)
  const low = (bands[0].count / (total || 1)) * 100 + '%'
  const elevated = ((bands[0].count + bands[1].count) / (total || 1)) * 100 + '%'
  const fill = total
    ? 'conic-gradient(var(--series) 0 ' + low + ', var(--warn) ' + low + ' ' + elevated + ', var(--red) ' + elevated + ' 100%)'
    : 'var(--line)'
  return <Panel title="Risk distribution" extra={<small>All time, {total ? pct(data.counts.flagged/total) : "—"} flagged</small>}>
    <div className="distribution">
      <div className="ring" style={{background: fill}}>
        {active && total>0 && <svg className="risk-arc" viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="44.5" fill="none" stroke="var(--card)" opacity=".78" strokeWidth="11"/>
          <circle key={active.band} cx="50" cy="50" r="44.5" fill="none" stroke={active.band==='HIGH'?'var(--red)':active.band==='LOW'?'var(--series)':'var(--warn)'} strokeWidth="11"
            pathLength="100" strokeDasharray={100*active.count/total+' 100'}
            strokeDashoffset={-100*bands.slice(0,bands.indexOf(active)).reduce((n,b)=>n+b.count,0)/total}/>
        </svg>}
        <div key={preview}><strong>{(active?.count ?? total).toLocaleString()}</strong><small>{active ? fmt(active.band) : 'payments'}</small></div>
      </div>
      <ul className="breakdown">{bands.map(({band, count}) => <li key={band}>
        <Link className="risk-link" to={'/transactions?riskBand='+band+'&sort=risk'} aria-label={'Review '+count+' '+fmt(band)+' risk payments'}
          onPointerEnter={()=>inspect(band)} onPointerLeave={()=>inspect(null)} onFocus={()=>inspect(band)} onBlur={()=>inspect(null)}>
          <span>{fmt(band)}</span><ChevronRight size={13} aria-hidden="true"/></Link><b>{count.toLocaleString()}</b><small>{total ? pct(count / total) : '—'}</small>
      </li>)}</ul>
    </div>
  </Panel>
}

interface Desk extends Overview {
  priority: (Payment & {case_id:string; assignee:string|null; case_status:string})[]
  workload: {unassigned:number; waiting:number; pending:number; resolved:number}
  recentSignals: Overview['signals']
  decisions: {id:string; actor:string; kind:string; at_ms:number}[]
}

function compareRisk(payment: Payment, baseline: Payment) {
  if (baseline.id === payment.id) return 'Choose another payment to compare with this score ('+baseline.score+').'
  const difference = payment.score - baseline.score
  const points = Math.abs(difference)
  const change = difference === 0 ? 'Same score' :
    points + (points === 1 ? ' point ' : ' points ') + (difference > 0 ? 'higher' : 'lower') + ' on this payment'
  return baseline.id.slice(0,11)+' scored '+baseline.score+' · '+change
}

function PaymentTrace({rows}: {rows: Payment[]}) {
  const [chosen, choose] = useState('')
  const index = Math.max(0, rows.findIndex(row => row.id === chosen))
  const [reference, setReference] = useState('')
  const baseline = rows.find(row => row.id === reference)
  const payment = rows[index]
  if (!payment) return null
  return <details className="payment-trace" open>
    <summary><span>Trace a payment</span><span>Show payment list</span></summary>
        {typeof document !== 'undefined' && document.fullscreenEnabled && <button type="button" className="focus-object" onClick={event=>{
          const panel = event.currentTarget.closest<HTMLElement>('.payment-trace')
          if (!panel) return
          const action = document.fullscreenElement === panel ? document.exitFullscreen() : panel.requestFullscreen()
          action.catch(()=>panel.scrollIntoView({block:'center',behavior:'instant'}))
        }}><span>Focus payment</span><span>Exit focus</span></button>}
    <div className="trace-head">
      <button type="button" disabled={index===0} onClick={()=>choose(rows[index-1].id)}>← Previous</button>
      <Link className="mono" to={'/transactions/'+payment.id}>{payment.id.slice(0,11)}</Link>
      <button type="button" disabled={index+1===rows.length} onClick={()=>choose(rows[index+1].id)}>Next →</button>
    </div>
    <div className="trace-route" key={payment.id} aria-live="polite">
      <div className="slip-amount">
        <small>{payment.currency} · {payment.region}</small>
        <strong>{cash(payment)}</strong>
        <small>{date(payment.created_at)}</small>
      </div>
      <div className="slip-risk">
        <small>{fmt(payment.band)} risk</small>
        <strong>{payment.score}<small> / 100</small></strong>
        <span className="score-track" aria-hidden="true"><i style={{width:payment.score+'%'}}/></span>
      </div>
      <div className="slip-decision">
        <small>Automated decision</small>
        <strong>{fmt(payment.decision)}</strong>
        <Link to={'/transactions/'+payment.id}>Inspect evidence&nbsp;→</Link>
      </div>
    </div>
    {rows.length>1 && <div className="trace-compare">
      <button type="button" aria-pressed={!!baseline} onClick={()=>setReference(baseline ? '' : payment.id)}>
        {baseline ? 'Clear comparison' : 'Compare risk scores'}
      </button>
      <span role="status">{baseline && compareRisk(payment, baseline)}</span>
    </div>}
    <label>Payment {index+1} of {rows.length}
      <input type="range" min="0" max={rows.length-1} value={index} disabled={rows.length===1}
        aria-label="Explore payments" aria-valuetext={payment.id+', '+cash(payment)+', '+fmt(payment.decision)}
        onChange={e=>choose(rows[Number(e.target.value)].id)}/>
    </label>
  </details>
}

function Priorities({data}: {data:Desk}) {
  const [filter, setFilter] = useState(0)
  const rows = filter === 0 ? data.priority : filter === 1 ? data.alerts : data.latest
  return <div className="split triage">
    <Panel title="Payment review" extra={<Selector label="Payment list"
      options={['Highest risk', 'Flagged', 'Latest']} selected={filter} choose={setFilter}/>}>
      <PaymentTrace key={filter} rows={rows}/>
      <div className="review-list">
        {rows.length ? <Table cols={['Transaction','Amount','Risk score','Automated', filter ? 'Received':'Investigation']}
          rows={rows.map((p,i) => [
            <Link className="mono" title={p.id} aria-label={'Transaction '+p.id} to={'/transactions/'+p.id}>{p.id.slice(0,11)}</Link>,
            <strong>{cash(p)}</strong>, <Score payment={p}/>, <Tag value={p.decision}/>,
            filter ? date(p.created_at) : <Link to={'/cases/'+data.priority[i].case_id}>
              {data.priority[i].assignee || 'Unassigned'}</Link>,
          ])}/> : <p className="empty">{filter ? 'No payments in this list.' : 'No visible cases awaiting a decision.'}</p>}
      </div>
      <div className="panel-foot"><small>{['Unresolved cases by score','Most recent reviews and declines','Most recent payments'][filter]}</small>
        <Link to={filter ? '/transactions' : '/cases?view=unresolved'}>{filter ? 'View ledger' : 'View cases'}</Link></div>
    </Panel>
    <details className="queue-details">
      <summary>Investigation queue · {data.workload.waiting.toLocaleString()} awaiting review</summary>
      <Link to="/cases">All cases</Link>
      <div className="workload">{([
        ['waiting','Awaiting review',data.workload.waiting], ['pending','Decision pending',data.workload.pending],
        ['resolved','Ready to close',data.workload.resolved],
      ] as const).map(([key,label,count])=><Link key={key} to={'/cases?view='+key}>
        <span className="queue-stage">{label}
 <span className="queue-meter" aria-hidden="true"><span style={{width:100*count/Math.max(1,data.workload.waiting+data.workload.pending+data.workload.resolved)+'%'}} /></span>
 </span><strong>{count.toLocaleString()}</strong></Link>)}</div>
      <div className="panel-foot"><span>All-time risk declines</span><Link to="/transactions?decision=DECLINE">{data.counts.declines.toLocaleString()}</Link></div>
    </details>
  </div>
}

function Signals({data}: {data:Desk}) {
  const maximum = Math.max(1,...data.recentSignals.map(row=>row.n))
  return <div className="split">
    <Panel title="Triggered signals" extra={<small>Last 24 hours</small>}>
      {data.recentSignals.length ? data.recentSignals.map(row=><div key={row.rule_id} className="signal">
        <span>{fmt(row.rule_id)}</span><span className="meter"><i style={{width:row.n*100/maximum+'%'}}/></span><b>{row.n}</b>
      </div>) : <p className="empty">No triggers in the last 24 hours.</p>}
    </Panel>
    <Panel title="Recent analyst decisions">
      {data.decisions.length ? data.decisions.map(row=><Link key={row.id} className="outcome" to={'/cases/'+row.id}>
        {fmt(row.kind.slice(5))} <small>{row.actor} on {date(row.at_ms)}</small></Link>) : <p className="empty">No outcomes recorded for visible cases.</p>}
    </Panel>
  </div>
}

export function Dashboard({monitor = false}: {monitor?: boolean}) {
  const [inspect, setInspect] = useState(false)
  const [bandsOpen, setBandsOpen] = useState(false)
  const [highlight, setHighlight] = useState<string>()
  const bands = ['LOW', 'ELEVATED', 'HIGH']
  return <Feed<Desk> path="risk/overview" freshness={data => ({
    time: data.asOf, simulator: data.simulationEnabled,
  })}>{data => <>
    {!monitor && <div className="desk-focus">
      <div role="group" aria-label="Show first">
        <button aria-pressed={!inspect} onClick={()=>setInspect(false)}>Review payments</button>
        <button aria-pressed={inspect} onClick={()=>setInspect(true)}>Risk breakdown</button>
      </div>
      <span className="risk-track" aria-hidden="true">
        {bands.map((band,i)=><i key={band} data-dim={bandsOpen && !!highlight && highlight !== band} style={{background:['var(--series)','var(--warn)','var(--red)'][i],width:100*(data.bands.find(b=>b.band===band)?.n??0)/(data.counts.total||1)+'%'}}/>)}
      </span>
      <button type="button" aria-expanded={bandsOpen} aria-controls="risk-band-list" onClick={() => {setHighlight(undefined); setBandsOpen(open => !open)}}>
        {data.counts.total ? pct(data.counts.flagged/data.counts.total) + ' flagged' : 'No payments'} / All-time risk bands {bandsOpen ? '−' : '+'}
      </button>
      <ul id="risk-band-list" hidden={!bandsOpen} aria-label="Payments by risk band, all time">
        {bands.map(band => {
          const n = data.bands.find(item => item.band === band)?.n ?? 0
          return <li key={band}><Link onFocus={() => setHighlight(band)} onBlur={() => setHighlight(undefined)}
            onPointerEnter={() => setHighlight(band)} onPointerLeave={() => setHighlight(undefined)}
            to={'/transactions?riskBand='+band+'&sort=risk'}>
            <span>{fmt(band)} risk</span><b>{n.toLocaleString()}</b>
            <small>{data.counts.total ? pct(n/data.counts.total) : '—'}</small>
          </Link></li>
        })}
      </ul>
    </div>}
    {!monitor && !inspect && <Priorities key="cases" data={data}/>}
    <dl className="tiles metrics ledger-totals" aria-label="Ledger totals">
      {([
        ['Transactions', data.counts.total, '/transactions', ArrowLeftRight],
        ['High risk', data.bands.find(b=>b.band==='HIGH')?.n ?? 0, '/transactions?riskBand=HIGH&sort=risk', ShieldAlert],
        ['Open cases', data.queue, '/cases', FolderOpen],
        ['Unassigned', data.workload.unassigned, '/cases?view=unassigned', UserRound],
      ] as const).map(([label,count,to,Icon])=><div key={label}>
        <dt><Icon size={16}/><Link to={to}>{label}</Link></dt><dd>{count.toLocaleString()}</dd>
      </div>)}
    </dl>
    <div key="reports" className={'split reports'+(inspect?' inspect-risk':'')}><Activity data={data}/><Distribution data={data}/></div>
    {!monitor && inspect && <Priorities key="cases" data={data}/>}
    <Signals data={data}/>
    {monitor && <><Priorities data={data}/><div className="split">
      <Panel title="Rule history" extra={<small>All time</small>}><Table cols={['Rule', 'Occurrences']}
        rows={data.signals.map(signal => [fmt(signal.rule_id), signal.n])}/></Panel>
      <Panel title="Regional activity" extra={<small>All time</small>}><Table cols={['Region', 'Volume', 'Flagged']}
        rows={data.segments.map(segment => [segment.region, segment.n, segment.flagged])}/></Panel>
    </div></>}
  </>}</Feed>
}
