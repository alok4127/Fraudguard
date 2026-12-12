import {useRef, useState, type FormEvent} from 'react'
import {Link, useParams} from 'react-router-dom'
import {useQueryClient} from '@tanstack/react-query'
import {ArrowLeft, ArrowUpRight} from 'lucide-react'
import {Feed, Panel, Tag, Tiles, Payments, Table, Timeline} from './ui'
import {type Detail, type Payment, type Case, api, date, fmt, cash} from './data'

export function useAction() {
  const client = useQueryClient()
  const pending = useRef(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  async function run(action: () => Promise<unknown>, success: string) {
    if (pending.current) return false
    pending.current = true
    setBusy(true)
    setMessage('')
    try {
      await action()
      await client.invalidateQueries()
      setMessage(success)
      return true
    } catch (error) {
      setMessage((error as Error).message)
      return false
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return {run, busy, message}
}

const paymentFilters = [
  ['status', 'Status', ['AUTHORIZED', 'CAPTURED', 'SETTLED', 'DECLINED', 'FAILED', 'REFUNDED', 'REVERSED']],
  ['riskBand', 'Risk band', ['LOW', 'ELEVATED', 'HIGH']],
  ['currency', 'Currency', ['INR', 'USD', 'EUR', 'GBP']],
] as const
const pageSize = 20

export function Transactions() {
  const [params, setParams] = useState('')
  const [page, setPage] = useState(0)
  const endpoint = 'transactions?size=' + pageSize + '&page=' + page + (params ? '&' + params : '')

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const query = new URLSearchParams()
    const form = new FormData(event.currentTarget)
    for (const [key, value] of form) {
      if (!value) continue
      if (key === 'from' || key === 'to') {
        const time = key === 'to' ? 'T23:59:59.999' : 'T00:00:00'
        query.set(key, String(new Date(String(value) + time).getTime()))
      } else query.set(key, String(value))
    }
    setParams(query.toString())
    setPage(0)
  }

  return <>
    <form className="filters" onSubmit={applyFilters} onReset={() => {setParams(''); setPage(0)}}>
      <label>Search<input name="q" placeholder="Transaction or account"/></label>
      {paymentFilters.map(([name, label, values]) => <label key={name}>{label}<select name={name}>
        <option value="">All</option>{values.map(value => <option key={value} value={value}>{name === 'currency' ? value : fmt(value)}</option>)}
      </select></label>)}
      <label>Min amount<input type="number" name="min" min="0" step="0.01"/></label>
      <label>Max amount<input type="number" name="max" min="0" step="0.01"/></label>
      <label>From<input type="date" name="from"/></label>
      <label>To<input type="date" name="to"/></label>
      <button className="primary">Apply filters</button><button type="reset">Clear</button>
    </form>
    <Feed<{items: Payment[]; total: number}> path={endpoint}>{data =>
      <Panel title="Payment ledger" extra={<small>{data.total.toLocaleString()} results</small>}>
        <Payments rows={data.items}/>
        <div className="actions">
          <button disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page + 1}</span>
          <button disabled={(page + 1) * pageSize >= data.total} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      </Panel>
    }</Feed>
  </>
}

function EvidenceView({detail}: {detail: Detail}) {
  return <Panel title="Contributing signals" extra={<small>Ruleset v{detail.payment.version}</small>}>
    {detail.risk.evidence.length ? <Table cols={['Signal', 'Observed', 'Threshold', 'Weight', 'Evidence']}
      rows={detail.risk.evidence.map(signal => [
        fmt(signal.rule_id), signal.observed, signal.threshold_value, '+' + signal.weight, signal.explanation,
      ])}/> : <p className="empty">No scoring rules were triggered.</p>}
  </Panel>
}
const paymentSteps: Record<string, string[]> = {
  AUTHORIZED: ['CAPTURED', 'REVERSED'], CAPTURED: ['SETTLED', 'REVERSED'], SETTLED: ['REFUNDED'],
}

export function PaymentDetail({user}: {user: string}) {
  const {id} = useParams()
  const action = useAction()
  return <Feed<Detail> path={'transactions/' + id}>{detail => {
    const payment = detail.payment
    return <>
      <div className="actions">
        <Link to="/transactions"><ArrowLeft size={15}/> Ledger</Link>
        {detail.caseId && <Link to={'/cases/' + detail.caseId}>Open linked case <ArrowUpRight size={15}/></Link>}
      </div>
      <p className="case-id mono">{id}</p>
      <Tiles items={[
        ['Amount', cash(payment)], ['Risk score', payment.score + '/100'],
        ['Risk decision', fmt(payment.decision)], ['Payment state', fmt(payment.state)],
      ]}/>
      <Panel title="Payment context"><Table cols={['Account', 'Instrument', 'Beneficiary', 'Device', 'Region', 'Received']}
        rows={[[payment.account_id, payment.instrument_id, payment.beneficiary, payment.device, payment.region, date(payment.created_at)]]}/>
      </Panel>
      <EvidenceView detail={detail}/>
      <Panel title="Lifecycle and audit"><Timeline rows={detail.events}/></Panel>
      {user === 'admin' && <div className="actions">
        {(paymentSteps[payment.state] ?? []).map(state => <button disabled={action.busy} key={state}
          onClick={() => void action.run(() => api('transactions/' + id + '/state', {state}), 'Payment updated.')}>
          Mark {fmt(state)}
        </button>)}
        <span role="status">{action.message}</span>
      </div>}
    </>
  }}</Feed>
}

export function Cases() {
  const [status, setStatus] = useState('active')
  return <Feed<Case[]> path="cases">{data => {
    const cases = data.filter(item => status === 'all' || (item.status === 'CLOSED' ? status === 'closed' : status === 'active'))
    return <Panel title="Investigation queue" extra={<label className="queue-filter">Status
      <select value={status} onChange={event => setStatus(event.target.value)}>
        <option value="active">Active</option><option value="closed">Closed</option><option value="all">All cases</option>
      </select>
    </label>}>
      {cases.length ? <Table cols={['Case', 'Priority', 'Status', 'Assignee', 'Age']} rows={cases.map(item => [
        <Link className="mono" aria-label={'Case ' + item.id} to={'/cases/' + item.id}>{item.id.slice(0, 12)}…</Link>,
        <Tag value={item.priority}/>, fmt(item.status), item.assignee || 'Unassigned',
        Math.max(0, Math.floor((Date.now() - item.opened_at) / 60000)) + ' min',
      ])}/> : <p className="empty">{status === 'all' ? 'No investigations yet.' : 'No ' + status + ' cases.'}</p>}
    </Panel>
  }}</Feed>
}

const caseSteps: Record<string, string[]> = {
  OPEN: ['IN_REVIEW'],
  IN_REVIEW: ['ESCALATED', 'FALSE_POSITIVE', 'CONFIRMED_SUSPICIOUS'],
  ESCALATED: ['FALSE_POSITIVE', 'CONFIRMED_SUSPICIOUS'],
  FALSE_POSITIVE: ['CLOSED'],
  CONFIRMED_SUSPICIOUS: ['CLOSED'],
}

function Investigation({record, user}: {record: Case; user: string}) {
  const action = useAction()
  const owners = user === 'admin' ? ['admin', 'analyst', 'reviewer'] : [user]
  const options = ['NOTE', ...(caseSteps[record.status] ?? [])]

  async function recordAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    const saved = await action.run(() => api('cases/' + record.id + '/actions', {
      version: record.version, action: fields.get('action'), note: fields.get('note'),
    }), 'Action recorded.')
    if (saved) form.reset()
  }

  return <Panel title="Investigation">
    <Link to={'/transactions/' + record.tx}>Inspect payment <ArrowUpRight size={14}/></Link>
    {record.status !== 'CLOSED' && <>
      <form className="actions" onSubmit={event => {
        event.preventDefault()
        const assignee = new FormData(event.currentTarget).get('owner')
        void action.run(() => api('cases/' + record.id + '/assign', {version: record.version, assignee}), 'Assignment saved.')
      }}>
        <label>Assign to<select name="owner" defaultValue={record.assignee || user}>
          {owners.map(owner => <option key={owner}>{owner}</option>)}
        </select></label>
        <button disabled={action.busy}>{record.assignee ? 'Assign' : 'Claim case'}</button>
      </form>
      {(user === 'admin' || record.assignee === user) && <form className="filters" onSubmit={recordAction}>
        <label>Action<select name="action" key={record.status}>{options.map(option =>
          <option value={option} key={option}>{option === 'NOTE' ? 'Add note' : fmt(option)}</option>)}</select></label>
        <label className="case-note">Investigation note<textarea name="note" maxLength={300} required/></label>
        <button className="primary" disabled={action.busy}>Record action</button>
      </form>}
    </>}
    <p className="form-feedback" role="status">{action.message}</p>
  </Panel>
}

export function CaseDetail({user}: {user: string}) {
  const {id} = useParams()
  return <Feed<{record: Case; detail: Detail; related: Payment[]}> path={'cases/' + id}>
    {({record, detail, related}) => <>
      <div className="actions"><Link to="/cases"><ArrowLeft size={15}/> Case queue</Link></div>
      <p className="case-id mono">{id}</p>
      <Tiles items={[
        ['Status', fmt(record.status)], ['Priority', fmt(record.priority)],
        ['Assignee', record.assignee || 'Unassigned'], ['Risk score', detail.payment.score],
      ]}/>
      <Investigation record={record} user={user}/>
      <EvidenceView detail={detail}/>
      <Panel title="Investigation timeline"><Timeline rows={detail.events}/></Panel>
      <Panel title="Related transactions"><Payments rows={related}/></Panel>
    </>}
  </Feed>
}
