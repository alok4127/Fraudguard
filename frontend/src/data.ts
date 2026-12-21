export interface Payment {id:string; account_id:string;instrument_id:string;beneficiary:string;device:string;region:string;amount:number;currency:string;state:string;created_at:number;score:number;band:string;decision:string;version:number}
export interface Entry {seq:number;kind:string;actor:string;note:string;at_ms:number}
export interface Evidence {rule_id:string;observed:string;threshold_value:string;weight:number;explanation:string}
export interface Detail {payment:Payment;risk:{assessment:{review_threshold:number;decline_threshold:number};evidence:Evidence[]};caseId:string;events:Entry[]}
export interface Case {id:string;tx:string;status:string;priority:string;assignee:string|null;opened_at:number;version:number}
export interface Overview {asOf:number;simulationEnabled?:boolean;recent:{bucket:number;total:number;flagged:number}[];counts:{total:number;flagged:number;declines:number};queue:number;bands:{band:string;n:number}[];latest:Payment[];alerts:Payment[];trends:{hour:number;total:number;flagged:number}[];signals:{rule_id:string;n:number}[];segments:{region:string;n:number;flagged:number}[]}
export interface Rule {id:string;title:string;enabled:boolean;weight:number}
export interface Metrics {tp:number;fp:number;tn:number;fn:number;precision:number;recall:number;f1:number;fpr:number;threshold:number}
export interface Evaluation {benchmark:{current:Metrics;testSize:number;calibrationSize:number;averagePrecision:number;tradeoffs:Metrics[]};version:number;outcomes:{kind:string;n:number}[]}
export async function api<T>(path:string,body?:unknown,signal?:AbortSignal):Promise<T>{
 const response=await fetch('/api/'+path,body===undefined?{signal}:{signal,method:'POST',headers:{'Content-Type':'application/json','X-FraudGuard':'console'},body:JSON.stringify(body)})
 if(!response.ok){if(response.status===401&&path!=='login'&&path!=='reauth')window.dispatchEvent(new Event('signed-out'))
 const error=await response.json().catch(()=>({}));throw new Error(error.message || (response.status===503 ? 'Writes unavailable. Check server health before retrying.' : response.status===401 ? 'Check your credentials and authenticator code.' : 'Request failed ('+response.status+')'))}
 const raw=await response.text();return (raw?JSON.parse(raw):undefined) as T
}
export const fmt=(s:string)=>s.toLowerCase().replaceAll('_',' ').replace(/^./,x=>x.toUpperCase())
export const date=(n:number)=>new Date(n).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})
export const pct=(n:number)=>(n*100).toFixed(1)+'%'
export const cash=(p:Payment)=>new Intl.NumberFormat(undefined,{style:'currency',currency:p.currency}).format(p.amount)


