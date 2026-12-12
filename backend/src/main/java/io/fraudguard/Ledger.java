package io.fraudguard;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.math.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import static io.fraudguard.Access.fail;

@Service
public class Ledger {
 final JdbcTemplate db;final Risk risk;
 Ledger(JdbcTemplate db,Risk risk){this.db=db;this.risk=risk;}
 public record Payment(String idempotencyKey,String account,String beneficiary,String device,String region,String amount,String currency,String issuer){}
 static String id(String prefix){return prefix+UUID.randomUUID().toString().substring(0,18);}
 static void check(boolean ok,String msg){if(!ok)throw fail(400,msg);}
 static boolean matches(String s,String pat){return s!=null && s.matches(pat);}
 static boolean one(String s,String... values){return Arrays.asList(values).contains(s);}
 void lock(){db.queryForObject("select version from engine_lock where id=1 for update",Integer.class);}
 int version(){return db.queryForObject("select version from engine_lock where id=1",Integer.class);}
 Map<String,Integer> weights(){Map<String,Integer> m=new HashMap<>();db.query("select id,weight from rules where enabled=true",(org.springframework.jdbc.core.RowCallbackHandler)r->m.put(r.getString(1),r.getInt(2)));return m;}
 Map<String,Object> row(String sql,Object...args){var rows=db.queryForList(sql,args);if(rows.isEmpty())throw fail(404,"Record unavailable");return rows.get(0);}
 void event(String tx,String kind,String actor,String note,long at){db.update("insert into events(tx,kind,actor,note,at_ms) values(?,?,?,?,?)",tx,kind,actor,note,at);}
 static String hash(String value){try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));}catch(NoSuchAlgorithmException e){throw new IllegalStateException(e);}}
 @Transactional public String ingest(Payment p,String actor){lock();return insert(p,actor,System.currentTimeMillis());}
 String insert(Payment p,String actor,long now){
 long start=System.nanoTime();
 check(matches(p.idempotencyKey,"[a-zA-Z0-9_-]{8,80}"),"Use an 8–80 character idempotency key");
 check(matches(p.account,"acct_[a-zA-Z0-9_-]{1,32}") && matches(p.beneficiary,"ben_[a-zA-Z0-9_-]{1,32}") && matches(p.device,"dev_[a-zA-Z0-9_-]{1,32}"),"Use synthetic acct_, ben_ and dev_ references");
 check(one(p.currency,"USD","INR","EUR","GBP") && one(p.region,"APAC","EMEA","AMER") && one(p.issuer,"OK","DECLINED","TIMEOUT"),"Unknown currency, region or issuer response");
 check(matches(p.amount,"[0-9]{1,10}(\\.[0-9]{1,2})?"),"Amount must be a decimal string with up to two decimal places");
 BigDecimal amount=new BigDecimal(p.amount).setScale(2);check(amount.signum()>0,"Amount must be positive");
 String fp=hash(String.join("|",p.account,p.beneficiary,p.device,p.region,amount.toPlainString(),p.currency,p.issuer));
 var existing=db.queryForList("select id,fingerprint from payments where idem=?",p.idempotencyKey);
 if(!existing.isEmpty()){if(!fp.equals(existing.get(0).get("fingerprint")))throw fail(409,"Idempotency key reused with a different payment");return existing.get(0).get("id").toString();}
 String tx=id("TX-"),instrument="tok_"+p.account.substring(5);
 db.update("insert into accounts(id,created_at) select ?,? where not exists(select 1 from accounts where id=?)",p.account,now,p.account);
 db.update("insert into instruments(id,account_id) select ?,? where not exists(select 1 from instruments where id=?)",instrument,p.account,instrument);
 db.update("insert into beneficiaries(id,created_at) select ?,? where not exists(select 1 from beneficiaries where id=?)",p.beneficiary,now,p.beneficiary);
 var hist=row("select count(case when created_at>=? then 1 end) as velocity,count(case when beneficiary=? then 1 end) as known,avg(case when currency=? and state in ('SETTLED','CAPTURED','AUTHORIZED','REFUNDED') then amount end) as baseline from payments where account_id=? and created_at<=?",now-300000,p.beneficiary,p.currency,p.account,now);
 var last=db.queryForList("select device,region,created_at from payments where account_id=? and created_at<=? order by created_at desc,id desc limit 1",p.account,now);
 int declines=db.queryForObject("select count(*) from events e join payments p on p.id=e.tx where p.account_id=? and e.kind='ISSUER_DECLINED' and e.at_ms between ? and ?",Integer.class,p.account,now-600000,now);
 BigDecimal base=hist.get("baseline")==null?new BigDecimal(p.currency.equals("INR")?"2000":"100"):(BigDecimal)hist.get("baseline");
 var c=new Risk.Context(((Number)hist.get("velocity")).intValue(),amount.divide(base,8,RoundingMode.DOWN),declines,((Number)hist.get("known")).intValue()==0,!last.isEmpty()&&!p.device.equals(last.get(0).get("device")),!last.isEmpty()&&!p.region.equals(last.get(0).get("region"))&&now-((Number)last.get(0).get("created_at")).longValue()<=1800000);
 var w=weights();int score=Risk.score(c,w);String decision=score>=80?"DECLINE":score>=risk.review?"REVIEW":"ALLOW";String band=score>=80?"HIGH":score>=risk.review?"ELEVATED":"LOW";
 String state=p.issuer.equals("TIMEOUT")?"FAILED":decision.equals("DECLINE")||p.issuer.equals("DECLINED")?"DECLINED":"AUTHORIZED";
 db.update("insert into payments(id,idem,fingerprint,account_id,instrument_id,beneficiary,device,region,amount,currency,state,created_at) values(?,?,?,?,?,?,?,?,?,?,?,?)",tx,p.idempotencyKey,fp,p.account,instrument,p.beneficiary,p.device,p.region,amount,p.currency,state,now);
 db.update("insert into assessments values(?,?,?,?,?,?,?)",tx,score,band,decision,version(),risk.review,80);
 for(var s:Risk.signals(c))if(w.containsKey(s.id()))db.update("insert into evidence values(?,?,?,?,?,?)",tx,s.id(),s.observed(),s.threshold(),w.get(s.id()),s.explanation());
 event(tx,"INITIATED",actor,"Payment received",now);event(tx,"RISK_ASSESSED","engine",decision,now);
 if(p.issuer.equals("DECLINED"))event(tx,"ISSUER_DECLINED","issuer","Simulated issuer response",now);
 event(tx,state,"engine","Payment state",now);
 if(!decision.equals("ALLOW")){db.update("insert into cases(id,tx,status,priority,opened_at) values(?,?,'OPEN',?,?)",id("CS-"),tx,band,now);event(tx,"CASE_OPENED","engine","Flagged for review",now);}
 db.update("update payments set latency_ms=? where id=?",(System.nanoTime()-start)/1000000,tx);
 return tx;
 }
 static final Map<String,List<String>> transitions=Map.of("AUTHORIZED",List.of("CAPTURED","REVERSED"),"CAPTURED",List.of("SETTLED","REVERSED"),"SETTLED",List.of("REFUNDED"));
 void move(String tx,String next,String actor,long at){var current=row("select state from payments where id=?",tx).get("state").toString();
 if(!transitions.getOrDefault(current,List.of()).contains(next))throw fail(409,"Invalid payment transition");
 db.update("update payments set state=? where id=?",next,tx);event(tx,next,actor,"Payment state",at);}
 @Transactional public void transition(String tx,String next,String actor){lock();move(tx,next,actor,System.currentTimeMillis());}
 static final List<String> scenarios=List.of("normal","velocity-spike","unusual-amount","new-beneficiary","repeated-failures","region-change","combined-risk");
 @Transactional public List<String> simulate(String scenario,String actor,long at){
 check(scenarios.contains(scenario),"Unknown scenario");lock();String suffix=UUID.randomUUID().toString().substring(0,8),acc="acct_"+suffix;
 var ids=new ArrayList<String>();int n=one(scenario,"velocity-spike","combined-risk")?6:scenario.equals("repeated-failures")?4:2;
 for(int i=0;i<n;i++){boolean last=i==n-1;long time=at-(n-1-i)*1000L;
 String amt=last && one(scenario,"unusual-amount","repeated-failures","combined-risk")?"8900.00":String.valueOf(80+Math.floorMod(suffix.hashCode()+i,30));
 String issuer=scenario.equals("repeated-failures")&&!last?"DECLINED":"OK";
 String tx=insert(new Payment(id("sim_"),acc,last&&one(scenario,"velocity-spike","new-beneficiary","region-change","combined-risk")?"ben_new_"+suffix:"ben_market","dev_"+(last&&one(scenario,"velocity-spike","region-change","combined-risk")?"mobile":"home"),last&&scenario.equals("region-change")?"EMEA":"APAC",amt,"USD",issuer),actor,time);
 if(row("select state from payments where id=?",tx).get("state").equals("AUTHORIZED")){move(tx,"CAPTURED",actor,time);move(tx,"SETTLED",actor,time);}ids.add(tx);}
 return ids;
 }
}
