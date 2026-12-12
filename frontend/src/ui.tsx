import {useQuery} from '@tanstack/react-query'
import {Link} from 'react-router-dom'
import {ArrowUpRight, ShieldCheck} from 'lucide-react'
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
        Synthetic payments <span aria-hidden="true">·</span> {snapshot.simulator ? 'Auto simulation on' : 'Manual simulation'}
      </small>}
      {stale && !query.isPaused && <button type="button" onClick={() => void query.refetch()}>Retry</button>}
    </div>}
    {children(query.data)}
  </>
}

export function Brand() {
  return <div className="brand"><span><ShieldCheck aria-hidden="true"/></span>FraudGuard</div>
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
    <tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, col) => <td key={col}>{cell}</td>)}</tr>)}</tbody>
  </table></div>
}

export function Payments({rows}: {rows: Payment[]}) {
  return <Table cols={['Transaction', 'Account', 'Amount', 'Decision', 'Received']} rows={rows.map(payment => [
    <Link className="mono" aria-label={'Transaction ' + payment.id}
      to={'/transactions/' + payment.id}>{payment.id.slice(0, 11)}… <ArrowUpRight size={13} aria-hidden="true"/></Link>,
    payment.account_id, cash(payment), <Tag value={payment.decision}/>, date(payment.created_at),
  ])}/>
}

export function Timeline({rows}: {rows: Entry[]}) {
  return <ol className="timeline">{rows.map(entry => <li key={entry.seq}>
    <strong>{fmt(entry.kind.replace(/^CASE_/, ''))}</strong><span>{entry.note}</span>
    <small>{entry.actor} · <time dateTime={new Date(entry.at_ms).toISOString()}>{date(entry.at_ms)}</time></small>
  </li>)}</ol>
}
