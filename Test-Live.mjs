// Run only against a separate local server with FG_LIVE_DEMO=false.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
const port=Number(process.argv[2]||18096)
assert.ok(Number.isInteger(port)&&port>0&&port<=65535)
const base='http://127.0.0.1:'+port+'/api/'
async function call(path, cookie='', body, expected=200, token=true){
  const r=await fetch(base+path,{headers:{cookie,'Content-Type':'application/json',...(token?{'X-FraudGuard':'console'}:{})},method:body?'POST':'GET',body:JSON.stringify(body),signal:AbortSignal.timeout(15000)})
  assert.equal(r.status,expected,path+' returned '+r.status)
  if(path==='login')return r.headers.get('set-cookie').split(';')[0]
  const raw=await r.text();return expected===200&&raw?JSON.parse(raw):raw
}
await call('stream','',undefined,401)
await call('risk/overview','',undefined,401)
const login=username=>call('login','',{username,password:process.env['FG_'+username.toUpperCase()+'_PASSWORD']})
const [admin,analyst,reviewer]=await Promise.all(['admin','analyst','reviewer'].map(login))
await call('rules',analyst,{id:'AMOUNT',enabled:true,weight:35,version:1},403)
await call('simulator/scenarios/normal/run',admin,{},403,false)
await call('simulator/reset',reviewer,{confirmation:'INVALID'},403)
await call('transactions',analyst,{idempotencyKey:'blocked-test'},403)
await call('transactions',reviewer,{idempotencyKey:'blocked-test'},403)
await call('transactions',admin,{idempotencyKey:'invalid-card-reference',account:'acct_4111111111111111',beneficiary:'ben_test',device:'dev_test',region:'APAC',amount:'50.00',currency:'USD',issuer:'OK'},400)
assert.equal((await call('ready')).databaseWritable,true)
assert.equal((await call('audit/integrity',admin)).valid,true)
const overview=()=>call('risk/overview',admin)
const before=await overview()
const visible=await call('risk/overview',analyst)
assert.ok(visible.latest.every(p=>p.account_id.startsWith('***')))
const payment={idempotencyKey:randomUUID(),account:'acct_test',beneficiary:'ben_test',device:'dev_test',region:'APAC',amount:'50.00',currency:'USD',issuer:'OK'}
const copies=await Promise.all(Array.from({length:8},()=>call('transactions',admin,payment)))
assert.equal(new Set(copies.map(x=>x.id)).size,1)
await call('transactions',admin,{...payment,amount:'77.00'},409)
const latencies=[]
await Promise.all(Array.from({length:8},async(_,worker)=>{
 for(let i=0;i<12;i++){
  const start=performance.now()
  if(i%4===0)await call('transactions',admin,{...payment,account:'acct_load_'+worker,idempotencyKey:randomUUID()})
  else {
   const d=await overview()
   assert.equal(d.bands.reduce((s,b)=>s+b.n,0),d.counts.total)
   assert.ok(d.latest.length)
  }
  latencies.push(performance.now()-start)
 }
}))
const after=await overview()
assert.equal(after.counts.total,before.counts.total+25)
assert.ok(after.recent.reduce((s,b)=>s+b.total,0)>=25)
assert.equal((await call('audit/integrity',admin)).valid,true)
console.log('Auth, role restrictions, write header, idempotency, conflict and snapshot checks passed')
console.log('96 mixed requests, 8 workers, p95',Math.ceil(latencies.sort((a,b)=>a-b)[91]),'ms. Count',before.counts.total,'->',after.counts.total)

const simulated = await call('simulator/scenarios/combined-risk/run',admin,{})
const last = simulated.ids.at(-1)
const detail = await call('transactions/'+last,admin)
const expected = detail.risk.evidence.reduce((sum, signal)=>sum+signal.weight,0)
assert.equal(detail.payment.score,Math.min(100,expected))
assert.equal(detail.payment.decision,'DECLINE')
assert.equal(detail.payment.state,'DECLINED')
assert.deepEqual(detail.risk.evidence.map(s=>s.rule_id).sort(),['AMOUNT','BENEFICIARY','DEVICE','VELOCITY'])
assert.ok(detail.risk.evidence.every(s=>s.observed && s.threshold_value && s.explanation))
const ranked = await call('transactions?sort=risk&riskBand=HIGH',admin)
assert.ok(ranked.items.every((p,i)=>p.band==='HIGH' && (!i || p.score<=ranked.items[i-1].score)))
await call('transactions?sort=invalid',admin,undefined,400)
const path = 'cases/'+detail.caseId
const record = async ()=>(await call(path,admin)).record
const version = (await record()).version
await call(path+'/actions',analyst,{version,action:'IN_REVIEW',note:'Unclaimed'},403)
await call(path+'/assign',analyst,{version,assignee:'admin'},403)
await call(path+'/assign',analyst,{version,assignee:'analyst'})
await call(path,reviewer,undefined,403)
assert.equal((await call('transactions/'+last,reviewer)).caseId,'')
assert.ok(!(await call('risk/overview',reviewer)).priority.some(p=>p.id===last))
const change={version:version+1,action:'IN_REVIEW',note:'Synthetic review'}
await call(path+'/actions',analyst,{...change,action:'CLOSED'},409)
await call(path+'/actions',analyst,{...change,note:' '},400)
await call(path+'/actions',analyst,{...change,note:'4111111111111111'},400)
const competing=await Promise.all([1,2].map(()=>fetch(base+path+'/actions',{method:'POST',
  headers:{cookie:analyst,'Content-Type':'application/json','X-FraudGuard':'console'},body:JSON.stringify(change)})))
assert.deepEqual(competing.map(r=>r.status).sort(),[200,409])
for(const action of ['ESCALATED','FALSE_POSITIVE','CLOSED']){
  await call(path+'/actions',analyst,{version:(await record()).version,action,note:'Synthetic '+action})
  assert.equal((await record()).status,action)
}
await call(path+'/actions',analyst,{...change,version:(await record()).version},409)
assert.equal((await call(path,analyst)).detail.events.filter(e=>e.kind==='CASE_IN_REVIEW').length,1)
assert.equal((await call('audit/integrity',admin)).valid,true)
await call('logout',analyst,{})
await call('me',analyst,undefined,401)
await call('stream',analyst,undefined,401)
console.log('Evidence, ordering, access scope, concurrent review, escalation, closure, audit and logout passed')
