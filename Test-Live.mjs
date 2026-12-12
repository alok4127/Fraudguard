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
  return expected===200? r.json():r.text()
}
await call('stream','',undefined,401)
await call('risk/overview','',undefined,401)
const login=username=>call('login','',{username,password:process.env['FG_'+username.toUpperCase()+'_PASSWORD']})
const [admin,analyst,reviewer]=await Promise.all(['admin','analyst','reviewer'].map(login))
await call('rules',analyst,{id:'AMOUNT',enabled:true,weight:35,version:1},403)
await call('simulator/scenarios/normal/run',admin,{},403,false)
await call('simulator/reset',reviewer,{confirmation:'INVALID'},403)
const overview=()=>call('risk/overview',admin)
const before=await overview()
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
console.log('Auth, role restrictions, write header, idempotency, conflict and snapshot checks passed')
console.log('96 mixed requests, 8 workers, p95',Math.ceil(latencies.sort((a,b)=>a-b)[91]),'ms. Count',before.counts.total,'->',after.counts.total)
