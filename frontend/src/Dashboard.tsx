import {useState, type KeyboardEvent} from 'react'
import {Link} from 'react-router-dom'
import {ArrowRight, Clock3} from 'lucide-react'
import {Feed, Panel, Tiles, Table, Tag} from './ui'
import {type Overview, fmt, pct, cash, date} from './data'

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
        + ' · ' + total.toLocaleString() + (total === 1 ? ' payment' : ' payments')
        + ' · ' + flagged.toLocaleString() + ' flagged',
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

function Activity({data}: {data: Overview}) {
  const [period, setPeriod] = useState(0)
  const [selected, select] = useState<number>()
  const [focused, focus] = useState<number>()
  const [hovered, hover] = useState<number>()
  const points = activityPoints(data, period)
  const max = Math.max(4, Math.ceil(Math.max(...points.map(point => point.total)) / 4) * 4)
  const latest = points[points.length - 1]
  const lastPayment = [...points].reverse().find(point => point.total > 0)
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
    <div className="chartkey">
      <span>Allowed</span><span>Flagged</span><small>{activityPeriods[period].resolution}</small>
    </div>
    <div className="activity-chart">
      <div className="scale" aria-hidden="true">{[4, 3, 2, 1, 0].map(level => <span key={level}>{(level * max / 4).toLocaleString()}</span>)}</div>
      <div className="columns" role="group" aria-label="Payment activity by time" onMouseLeave={() => hover(undefined)}>
        {points.map(point => <button type="button" key={point.bucket} className="bar"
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
  </Panel>
}

function Distribution({data}: {data: Overview}) {
  const total = data.counts.total
  const bands = ['LOW', 'ELEVATED', 'HIGH'].map(band => ({
    band, count: data.bands.find(item => item.band === band)?.n ?? 0,
  }))
  const low = (bands[0].count / (total || 1)) * 100 + '%'
  const elevated = ((bands[0].count + bands[1].count) / (total || 1)) * 100 + '%'
  const fill = total
    ? 'conic-gradient(var(--series) 0 ' + low + ', var(--warn) ' + low + ' ' + elevated + ', var(--red) ' + elevated + ' 100%)'
    : 'var(--line)'
  return <Panel title="Risk distribution" extra={<small>All time</small>}>
    <div className="distribution">
      <div className="ring" style={{background: fill}}>
        <div><strong>{total.toLocaleString()}</strong><small>payments</small></div>
      </div>
      <ul className="breakdown">{bands.map(({band, count}) => <li key={band}>
        <span>{fmt(band)}</span><b>{count.toLocaleString()}</b><small>{total ? pct(count / total) : '—'}</small>
      </li>)}</ul>
    </div>
  </Panel>
}

function Recent({data}: {data: Overview}) {
  const [filter, setFilter] = useState(0)
  const rows = filter ? data.alerts : data.latest
  return <div className="recent">
    <Panel title="Payment activity" extra={<Selector label="Payment list"
      options={['Latest', 'Flagged']} selected={filter} choose={setFilter}/>}>
      <div className="scroll">
        <table aria-label={filter ? 'Flagged payments' : 'Latest payments'}>
          <thead><tr>{['Transaction', 'Account', 'Amount', 'Risk score', 'Decision', 'Received'].map(label =>
            <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{rows.map(payment => <tr key={payment.id}>
            <td><Link className="mono" aria-label={'Transaction ' + payment.id} title={payment.id}
              to={'/transactions/' + payment.id}>{payment.id.slice(0, 11)}…</Link></td>
            <td>{payment.account_id}</td><td>{cash(payment)}</td><td>{payment.score}/100</td>
            <td><Tag value={payment.decision}/></td>
            <td><time dateTime={new Date(payment.created_at).toISOString()}>{date(payment.created_at)}</time></td>
          </tr>)}</tbody>
        </table>
        {!rows.length && <p className="empty">{filter ? 'No flagged payments yet.' : 'No payments yet.'}</p>}
      </div>
      <Link className="openledger" to={filter ? '/cases' : '/transactions'}>
        {filter ? 'Open review queue' : 'Open full ledger'}<ArrowRight size={15}/>
      </Link>
    </Panel>
  </div>
}

export function Dashboard({monitor = false}: {monitor?: boolean}) {
  return <Feed<Overview> path="risk/overview" freshness={data => ({
    time: data.asOf, simulator: data.simulationEnabled,
  })}>{data => <>
    <Tiles items={[
      ['Transactions', data.counts.total.toLocaleString()],
      ['Flagged rate', data.counts.total ? pct(data.counts.flagged / data.counts.total) : '—'],
      ['Open cases', data.queue.toLocaleString()],
      ['Risk declines', data.counts.declines.toLocaleString()],
    ]}/>
    <div className="split reports"><Activity data={data}/><Distribution data={data}/></div>
    {monitor ? <div className="split">
      <Panel title="Triggered signals"><Table cols={['Rule', 'Occurrences']}
        rows={data.signals.map(signal => [fmt(signal.rule_id), signal.n])}/></Panel>
      <Panel title="Regional activity"><Table cols={['Region', 'Volume', 'Flagged']}
        rows={data.segments.map(segment => [segment.region, segment.n, segment.flagged])}/></Panel>
    </div> : <Recent data={data}/>}
  </>}</Feed>
}
