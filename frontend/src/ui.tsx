import {useQuery} from '@tanstack/react-query'
import {Link, useLocation} from 'react-router-dom'
import {ArrowUpRight, RefreshCw} from 'lucide-react'
import {api, cash, date, fmt, type Payment, type Entry} from './data'
import {useRefreshInterval} from './preferences'
import type {ReactNode} from 'react'

export function Feed<T>({path, children, freshness}: {
  path: string
  children: (data: T) => ReactNode
  freshness?: (data: T) => {time: number; simulator?: boolean}
}) {
  const interval = useRefreshInterval()
  const query = useQuery({queryKey: [path], queryFn: ({signal}) => api<T>(path, undefined, signal), refetchInterval: interval})

  if (query.data === undefined && query.isPending) return <>
    <p className="sr-only" role="status">{query.isPaused ? 'Waiting for a network connection' : 'Loading workspace'}</p>
    <div className="loading-panel" aria-hidden="true"><i/><i/><i/></div>
  </>
  if (query.data === undefined) return <div role="alert" className="notice">
    <p>{query.error?.message || 'Data unavailable'}</p>
    <button onClick={() => void query.refetch()}>Retry</button>
  </div>

  const snapshot = freshness?.(query.data)
  const updatedAt = new Date(snapshot?.time ?? query.dataUpdatedAt)
  const stale = query.isError || query.isPaused
  return <>
    {(snapshot || stale) && <div className={'freshness' + (stale ? ' stale' : '')}>
      <span>{stale ? 'Showing last snapshot' : 'Ledger synced'}</span>
      <time dateTime={updatedAt.toISOString()}>{updatedAt.toLocaleTimeString()}</time>
      {snapshot?.simulator !== undefined && <small>
        {snapshot.simulator ? 'Auto simulation on' : 'Manual simulation'}
      </small>}
      <button type="button" aria-label="Refresh snapshot" disabled={query.isFetching || query.isPaused} onClick={() => void query.refetch()}><RefreshCw size={14}/></button>
    </div>}
    {children(query.data)}
  </>
}

export function Brand() {
  return <div className="brand"><span><svg viewBox="0 0 32 36" fill="none" aria-hidden="true"><path fill="currentColor" d="M16 0 31 6v10c0 10-8 16-15 20C9 32 1 26 1 16V6z"/><path fill="var(--rail)" d="M8 11h17l-3 4H13v3h7l-3 4h-4v5l-5-5z"/></svg></span>FraudGuard</div>
}

export function Tag({value}: {value: string}) {
  return <span className={'tag ' + value.toLowerCase()}>{fmt(value)}</span>
}

export function Panel({title, extra, children}: {title: string; extra?: ReactNode; children: ReactNode}) {
  return <section className="panel"><header><h2>{title}</h2>{extra}</header>{children}</section>
}

export function Tiles({items}: {items: [string, string | number][]}) {
  return <dl className="tiles">{items.map(([label, value]) => <div key={label}>
    <dt>{label}</dt><dd>{value}</dd>
  </div>)}</dl>
}

export function Table({cols, rows}: {cols: string[]; rows: ReactNode[][]}) {
  if (!rows.length) return <p className="empty">No matching records.</p>
  return <div className="scroll"><table>
    <thead><tr>{cols.map(column => <th scope="col" key={column}>{column}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, col) => <td key={col} data-label={cols[col]}>{cell}</td>)}</tr>)}</tbody>
  </table></div>
}

export function Score({payment}: {payment:Payment}) {
  return <span className={'score '+payment.band.toLowerCase()}><b>{payment.score}</b>
    <span className="meter" aria-hidden="true"><i style={{width: payment.score+'%'}}/></span>
    <span className="sr-only"> out of 100, {fmt(payment.band)} risk</span></span>
}

export function Payments({rows}: {rows: Payment[]}) {
  const location = useLocation()
  const selected = location.state?.selected
  const ledger = location.pathname === '/transactions'
  return <div className="ledger"><Table cols={['Transaction', 'Account', 'Amount', 'Risk score', 'Automated', 'Payment state', 'Received']} rows={rows.map(payment => [
    <Link className="mono" aria-label={'Transaction ' + payment.id} title={payment.id}
      aria-current={selected === payment.id ? 'true' : undefined}
      state={ledger ? {ledger:location.search, filters:location.state?.filters} : undefined}
      to={'/transactions/' + payment.id}>{payment.id.slice(0, 11)} <ArrowUpRight size={13} aria-hidden="true"/></Link>,
    payment.account_id, <strong>{cash(payment)}</strong>, <Score payment={payment}/>, <Tag value={payment.decision}/>, fmt(payment.state), date(payment.created_at),
  ])}/></div>
}

export function Timeline({rows}: {rows: Entry[]}) {
  return <ol className="timeline">{rows.map(entry => <li key={entry.seq} className={entry.kind.startsWith('CASE_') ? 'case-event' : ''}>
    <strong>{fmt(entry.kind)}</strong><span>{entry.note}</span>
    <small>{entry.actor} · <time dateTime={new Date(entry.at_ms).toISOString()}>{date(entry.at_ms)}</time></small>
  </li>)}</ol>
}
