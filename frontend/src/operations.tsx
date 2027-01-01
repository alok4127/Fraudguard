import {useRef, useState, type FormEvent} from 'react'
import {Link, useParams, useLocation, useNavigate, useSearchParams} from 'react-router-dom'
import {confirmIdentity, type Session} from './security'
import {useQuery, useQueryClient} from '@tanstack/react-query'
import {ArrowLeft} from 'lucide-react'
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
  ['decision','Automated decision',['ALLOW','REVIEW','DECLINE']],
  ['currency', 'Currency', ['INR', 'USD', 'EUR', 'GBP']],
] as const
const pageSize = 20

export function Transactions() {
  const location = useLocation()
  const navigate = useNavigate()
  const filters:Record<string,string> = location.state?.filters ?? Object.fromEntries(new URLSearchParams(location.search))
  const page = Math.max(0, Number(filters.page) || 0)
  const query = new URLSearchParams({size:String(pageSize), page:String(page)})
  const [error,setError] = useState('')
  for (const name of ['q','status','decision','riskBand','currency','min','max','sort','from','to']) {
    const value = filters[name]
    if (!value) continue
    if (name === 'from' || name === 'to') {
      const time = name === 'to' ? 'T23:59:59.999' : 'T00:00:00'
      query.set(name,String(new Date(value+time).getTime()))
    } else query.set(name,value)
  }
  function update(next:Record<string,string>) {
    setError('')
    navigate('/transactions',{state:{filters:next}})
  }
  const [expandedKey, setExpandedKey] = useState<string>()
  const advancedCount = Object.entries(filters).filter(([key,value]) =>
    ['status','decision','riskBand','currency','min','max','from','to','sort'].includes(key)
    && value && !(key === 'sort' && value === 'newest')).length
  const advancedOpen = expandedKey === location.key
  function applyFilters(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = Object.fromEntries(new FormData(event.currentTarget)) as Record<string,string>
    if ((values.min && values.max && Number(values.min)>Number(values.max)) ||
        (values.from && values.to && values.from>values.to)) setExpandedKey(location.key)
    if (values.min && values.max && Number(values.min)>Number(values.max)) return setError('Minimum amount exceeds maximum.')
    if (values.from && values.to && values.from>values.to) return setError('Start date follows end date.')
    update({...values,q:values.q.trim()})
  }
  return <>
    <form key={location.key} className="filters search" onSubmit={applyFilters} onReset={()=>update({})}>
      <label>Search<input name="q" type="search" maxLength={64} defaultValue={filters.q} placeholder="Transaction or account"/></label>
      <button className="filter-toggle" type="button" aria-controls="payment-filters" aria-expanded={advancedOpen}
        onClick={() => setExpandedKey(advancedOpen ? undefined : location.key)}>
        {advancedOpen ? 'Hide filters' : 'More filters'}{advancedCount > 0 ? ' (' + advancedCount + ')' : ''}
      </button>
      <div id="payment-filters" onInvalidCapture={() => setExpandedKey(location.key)}>
      {paymentFilters.map(([name, label, values]) => <label key={name}>{label}<select name={name} defaultValue={filters[name]}>
        <option value="">All</option>{values.map(value => <option key={value} value={value}>{name === 'currency' ? value : fmt(value)}</option>)}
      </select></label>)}
      <label>Sort by<select name="sort" defaultValue={filters.sort}>
        <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
        <option value="risk">Highest risk</option><option value="amount">Largest amount (nominal)</option>
      </select></label>
      <label>Min amount<input type="number" name="min" defaultValue={filters.min} min="0" step="0.01"/></label>
      <label>Max amount<input type="number" name="max" defaultValue={filters.max} min="0" step="0.01"/></label>
      <label>From<input type="date" name="from" defaultValue={filters.from}/></label>
      <label>To<input type="date" name="to" defaultValue={filters.to}/></label>
      </div>
      <button className="primary">Apply filters</button><button type="reset">Clear</button>
      {error && <p role="alert">{error}</p>}
    </form>
    <Feed<{items: Payment[]; total: number}> path={'transactions?'+query}>{data =>
      <Panel title="Payment ledger" extra={<small role="status">{data.total.toLocaleString()} results</small>}>
        <Payments rows={data.items}/>
        <div className="actions pagination">
          <button disabled={page === 0} onClick={() => update({...filters,page:String(page-1)})}>Previous</button>
          <span>{page + 1} / {Math.max(1,Math.ceil(data.total/pageSize))}</span>
          <button disabled={(page + 1) * pageSize >= data.total} onClick={() => update({...filters,page:String(page+1)})}>Next</button>
        </div>
      </Panel>
    }</Feed>
  </>
}

function observedValue(value: string) {
  const multiple = /^(\d+(?:\.\d+)?)x$/i.exec(value)
  return multiple ? Number(multiple[1]).toFixed(2) + '×' : value
}

function EvidenceView({detail}: {detail: Detail}) {
  const {assessment, evidence} = detail.risk
  const sum = evidence.reduce((total,signal)=>total+signal.weight,0)
  return <Panel title="Contributing signals" extra={<small>Ruleset v{detail.payment.version}</small>}>
    <div className="thresholds"><strong>{detail.payment.score} / 100</strong>
      <span>Review ≥ {assessment.review_threshold}</span><span>Decline ≥ {assessment.decline_threshold}</span>
      {sum>100 && <span>{sum} points capped at 100</span>}</div>
    {evidence.length ? evidence.map(signal=><div className="evidence" key={signal.rule_id}>
      <div><strong>{fmt(signal.rule_id)}</strong><small>{signal.explanation}</small></div>
      <div title={signal.observed}><small>Observed</small>{observedValue(signal.observed)}</div>
      <div><small>Threshold</small>{signal.threshold_value}</div>
      <div><small>Weight +{signal.weight}</small><span className="meter" aria-hidden="true"><i style={{width:signal.weight+'%'}}/></span></div>
    </div>) : <p className="empty">No scoring rules were triggered.</p>}
  </Panel>
}

function Outcome({detail}:{detail:Detail}) {
  const outcome = detail.events.find(e=>['CASE_FALSE_POSITIVE','CASE_CONFIRMED_SUSPICIOUS'].includes(e.kind))
  return <div className="outcome-line"><span>Analyst decision</span>
    <strong>{outcome ? fmt(outcome.kind.slice(5)) : detail.caseId ? 'Pending' : 'No visible decision'}</strong>
    {outcome && <small>{outcome.actor} on {date(outcome.at_ms)}</small>}</div>
}

const paymentSteps: Record<string, string[]> = {
  AUTHORIZED: ['CAPTURED', 'REVERSED'], CAPTURED: ['SETTLED', 'REVERSED'], SETTLED: ['REFUNDED'],
}

export function PaymentDetail({session}: {session: Session}) {
  const {id} = useParams()
  const action = useAction()
  const location = useLocation()
  return <Feed<Detail> path={'transactions/' + id}>{detail => {
    const payment = detail.payment
    return <>
      <div className="actions">
        <Link to={ "/transactions"+(location.state?.ledger ?? "") } state={{selected:id, filters:location.state?.filters}}><ArrowLeft size={15}/> Ledger</Link>
        {detail.caseId && <Link to={'/cases/' + detail.caseId}>Open linked case</Link>}
      </div>
      <p className="case-id mono">{id}</p>
      <Tiles items={[
        ['Amount', cash(payment)], ['Risk score', payment.score + '/100'],
        ['Automated decision', fmt(payment.decision)], ['Payment state', fmt(payment.state)],
      ]}/>
      <Outcome detail={detail}/>
      <EvidenceView detail={detail}/>
      <Panel title="Payment context"><Table cols={['Account', 'Instrument', 'Beneficiary', 'Device', 'Region', 'Received']}
        rows={[[payment.account_id, payment.instrument_id, payment.beneficiary, payment.device, payment.region, date(payment.created_at)]]}/>
      </Panel>
      <Panel title="Lifecycle and audit"><Timeline rows={detail.events}/></Panel>
      {session.role === 'admin' && <div className="actions">
        {(paymentSteps[payment.state] ?? []).map(state => <button disabled={action.busy} key={state}
          onClick={async () => await confirmIdentity(session, 'Confirm payment state change', payment.id + ', ' + fmt(payment.state) + ' → ' + fmt(state)) && action.run(() => api('transactions/' + id + '/state', {state}), 'Payment updated.')}>
          Mark {fmt(state)}
        </button>)}
        <span role="status">{action.message}</span>
      </div>}
    </>
  }}</Feed>
}

export function Cases() {
  const [params,setParams] = useSearchParams()
  const status = params.get('view') || 'active'
  const [term,search] = useState('')
  const [page,setPage] = useState(0)
  return <Feed<Case[]> path="cases">{data => {
    const cases = data.filter(item => {
      const closed = item.status === 'CLOSED'
      const unresolved = ['OPEN','IN_REVIEW','ESCALATED'].includes(item.status)
      if (!([item.id,item.tx,item.assignee || 'Unassigned'].join(' ').toLowerCase().includes(term.trim().toLowerCase()))) return false
      switch (status) {
        case 'all': return true
        case 'closed': return closed
        case 'waiting': return item.status === 'OPEN'
        case 'unassigned': return !closed && !item.assignee
        case 'unresolved': return unresolved
        case 'pending': return unresolved && item.status !== 'OPEN'
        case 'resolved': return !closed && !unresolved
        default: return !closed
      }
    })
    const pages = Math.max(1,Math.ceil(cases.length/pageSize))
    const current = Math.min(page,pages-1)
    return <Panel title="Investigation queue" extra={<label className="queue-filter">Status
      <select value={status} onChange={event => {setPage(0);setParams({view:event.target.value})}}>
        <option value="active">Active</option><option value="waiting">Awaiting review</option>
        <option value="unassigned">Unassigned</option><option value="pending">Decision pending</option>
        <option value="unresolved">Unresolved</option><option value="resolved">Ready to close</option><option value="closed">Closed</option><option value="all">All cases</option>
      </select>
    </label>}>
      <div className="actions"><input type="search" aria-label="Search investigations" placeholder="Case, payment or assignee" value={term} onChange={e=>{search(e.target.value);setPage(0)}}/><small>{cases.length} cases</small></div>
      {cases.length ? <Table cols={['Case', 'Priority', 'Status', 'Assignee', 'Opened','Payment']} rows={cases.slice(current*pageSize,(current+1)*pageSize).map(item => [
        <Link className="mono" aria-label={'Case ' + item.id} state={{view:status}} to={'/cases/' + item.id}>{item.id.slice(0, 12)}…</Link>,
        <Tag value={item.priority}/>, fmt(item.status), item.assignee || 'Unassigned',
        date(item.opened_at), <Link className="mono" to={'/transactions/'+item.tx}>{item.tx.slice(0,11)}</Link>,
      ])}/> : <p className="empty">No matching investigations.</p>}
      {pages>1 && <div className="actions pagination"><button disabled={!current} onClick={()=>setPage(current-1)}>Previous</button>
        {current+1} / {pages}<button disabled={current+1>=pages} onClick={()=>setPage(current+1)}>Next</button></div>}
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

function Investigation({record, session}: {record: Case; session: Session}) {
  const action = useAction()
  const [draftVersion, draft] = useState<number>()
  const changed = draftVersion !== undefined && draftVersion !== record.version
  const user = session.username
  const users = useQuery({queryKey:['users'], queryFn: () => api<string[]>('users'), enabled:session.role === 'admin'})
  const owners = users.data ?? [user]
  const options = ['NOTE', ...(caseSteps[record.status] ?? [])]

  async function recordAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    if (changed) return
    const saved = await action.run(() => api('cases/' + record.id + '/actions', {
      version: record.version, action: fields.get('action'), note: fields.get('note'),
    }), 'Action recorded.')
    if (saved) { draft(undefined); form.reset() }
  }

  return <Panel title="Investigation">
    <Link to={'/transactions/' + record.tx}>Inspect payment</Link>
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
      {(session.role === 'admin' || record.assignee === user) && <form className="filters" onInput={()=>draft(draftVersion ?? record.version)} onSubmit={recordAction}>
        <label>Action<select name="action" key={record.status}>{options.map(option =>
          <option value={option} key={option}>{option === 'NOTE' ? 'Add note' : fmt(option)}</option>)}</select></label>
        <label className="case-note">Investigation note<textarea name="note" maxLength={300} required/></label>
        <button className="primary" disabled={action.busy || changed}>Record action</button>
      </form>}
    </>}
    {changed && <p role="alert">Case updated. Check the new status and timeline before continuing. <button onClick={()=>draft(undefined)}>I reviewed the changes</button></p>}
    <p className="form-feedback" role="status">{action.message}</p>
  </Panel>
}

export function CaseDetail({session}: {session: Session}) {
  const {id} = useParams()
  const location = useLocation()
  return <Feed<{record: Case; detail: Detail; related: Payment[]}> path={'cases/' + id}>
    {({record, detail, related}) => <>
      <div className="actions"><Link to={location.state?.view ? "/cases?view="+location.state.view : "/cases"}><ArrowLeft size={15}/> Case queue</Link></div>
      <p className="case-id mono">{id}</p>
      <Tiles items={[
        ['Status', fmt(record.status)], ['Priority', fmt(record.priority)],
        ['Assignee', record.assignee || 'Unassigned'], ['Risk score', detail.payment.score],
      ]}/>
      <div className="thresholds"><strong>{cash(detail.payment)}</strong>Payment status {fmt(detail.payment.state)} <span>Automated decision {fmt(detail.payment.decision)}</span></div>
      <Outcome detail={detail}/>
      <div className="split case-work"><div><Investigation record={record} session={session}/>
        <EvidenceView detail={detail}/></div>
        <Panel title="Investigation timeline"><Timeline rows={detail.events.slice().reverse()}/></Panel>
      </div>
      <Panel title="Related transactions"><Payments rows={related}/></Panel>
    </>}
  </Feed>
}
