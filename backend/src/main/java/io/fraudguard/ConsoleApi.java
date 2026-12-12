package io.fraudguard;
import org.springframework.web.bind.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.boot.*;
import org.springframework.stereotype.Component;
import jakarta.servlet.http.HttpServletRequest;
import java.util.*;
import java.math.*;
import static io.fraudguard.Access.*;
import static io.fraudguard.Ledger.*;

@RestController @RequestMapping("/api")
public class ConsoleApi {
 final Ledger ledger;final JdbcTemplate db;
 final Risk risk;
 final LiveDemo live;
 final Sessions sessions;
 ConsoleApi(Ledger ledger, JdbcTemplate db, Risk risk, LiveDemo live, Sessions sessions){this.live=live;this.ledger=ledger;this.db=db;this.risk=risk;this.sessions=sessions;}
 static final String joined=" from payments p join assessments a on p.id=a.tx ";
 static final String cols="p.id,p.account_id,p.instrument_id,p.beneficiary,p.device,p.region,p.amount,p.currency,p.state,p.created_at,a.score,a.band,a.decision,a.version";
 private volatile boolean initialized;
 @org.springframework.context.event.EventListener(org.springframework.boot.context.event.ApplicationReadyEvent.class)
 public void initialized(){initialized=true;}
 @GetMapping("/ready") Map<String,?> ready(){if(!initialized)throw Access.fail(503,"Starting ledger");return Map.of("ready",db.queryForObject("select count(*) from engine_lock",Integer.class)==1,"localDemoLogin",sessions.localDemoLogin());}
 @GetMapping("/system-health") Map<String,?> health(){return Map.of("database",db.execute((org.springframework.jdbc.core.ConnectionCallback<String>)c->c.getMetaData().getDatabaseProductName()),"latency",ledger.row("select coalesce(avg(latency_ms),0) as mean_ms,coalesce(max(latency_ms),0) as max_ms from payments"),"version",ledger.version(),"timestamp",System.currentTimeMillis());}
 @PostMapping("/transactions") Map<String,?> create(@RequestBody Payment body,HttpServletRequest r){return Map.of("id",ledger.ingest(body,actor(r)));}
 @GetMapping("/transactions") Map<String,?> list(@RequestParam Map<String,String> q){
 var args=new ArrayList<Object>();var where=new StringBuilder(" where 1=1 ");
 for(var entry:Map.of("status","p.state","riskBand","a.band","currency","p.currency","account","p.account_id").entrySet())if(!q.getOrDefault(entry.getKey(),"").isBlank()){where.append(" and "+entry.getValue()+"=?");args.add(q.get(entry.getKey()));}
 if(!q.getOrDefault("q","").isBlank()){String term=q.get("q").toLowerCase(Locale.ROOT);where.append(" and (position(? in lower(p.id))>0 or position(? in lower(p.account_id))>0)");args.add(term);args.add(term);}
 try{
 for(var entry:Map.of("min","p.amount>=","max","p.amount<=","from","p.created_at>=","to","p.created_at<=").entrySet())if(!q.getOrDefault(entry.getKey(),"").isBlank()){
 where.append(" and "+entry.getValue()+"?");args.add(one(entry.getKey(),"from","to")?(Object)Long.valueOf(q.get(entry.getKey())):new BigDecimal(q.get(entry.getKey())));}
 int page=Integer.parseInt(q.getOrDefault("page","0")),size=Integer.parseInt(q.getOrDefault("size","25"));check(page>=0&&page<=1000000&&size>0&&size<=100,"Invalid page or size");
 int total=db.queryForObject("select count(*)"+joined+where,Integer.class,args.toArray());args.add(size);args.add(page*size);
 return Map.of("total",total,"items",db.queryForList("select "+cols+joined+where+" order by p.created_at desc,p.id desc limit ? offset ?",args.toArray()));}
 catch(NumberFormatException ex){throw fail(400,"Invalid numeric filter");}}
 @GetMapping("/transactions/{id}/risk-assessment") Map<String,?> assessment(@PathVariable String id){return Map.of("assessment",ledger.row("select * from assessments where tx=?",id),"evidence",db.queryForList("select * from evidence where tx=? order by weight desc",id));}
 @GetMapping("/transactions/{id}") Map<String,?> detail(@PathVariable String id,HttpServletRequest req){
 var c=db.queryForList("select * from cases where tx=?",id);
 boolean visible=c.isEmpty()||allowed(c.get(0),actor(req));
 return Map.of("payment",ledger.row("select "+cols+joined+" where p.id=?",id),"risk",assessment(id),"caseId",visible&&!c.isEmpty()?c.get(0).get("id"):"","events",db.queryForList("select * from events where tx=?"+(visible?"":" and kind not like 'CASE_%'")+" order by seq",id));
 }
 record Change(String state){}
 @PostMapping("/transactions/{id}/state") void transition(@PathVariable String id,@RequestBody Change c,HttpServletRequest r){admin(r);ledger.transition(id,c.state,actor(r));}
 @GetMapping("/risk/overview")
 @Transactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
 public Map<String,?> overview(HttpServletRequest request){
   live.observe();
   long now = System.currentTimeMillis();
   long recentStart = (now / 10_000 - 29) * 10_000;
   long hourlyStart = (now / 3_600_000 - 23) * 3_600_000;
   String user = actor(request);
   return Map.ofEntries(
     Map.entry("asOf", now),
     Map.entry("simulationEnabled", live.enabled()),
     Map.entry("recent", db.queryForList("select floor(p.created_at/10000.0) as bucket,count(*) as total,count(case when a.decision<>'ALLOW' then 1 end) as flagged" + joined + " where p.created_at>=? group by floor(p.created_at/10000.0) order by 1", recentStart)),
     Map.entry("counts", ledger.row("select count(*) as total,count(case when decision<>'ALLOW' then 1 end) as flagged,count(case when decision='DECLINE' then 1 end) as declines from assessments")),
     Map.entry("queue", db.queryForObject("select count(*) from cases where status<>'CLOSED' and (?='admin' or assignee is null or assignee=?)", Integer.class, user, user)),
     Map.entry("bands", db.queryForList("select band,count(*) as n from assessments group by band")),
     Map.entry("alerts", db.queryForList("select " + cols + joined + " where a.decision<>'ALLOW' order by p.created_at desc,p.id desc limit 6")),
     Map.entry("latest", db.queryForList("select " + cols + joined + " order by p.created_at desc,p.id desc limit 8")),
     Map.entry("trends", db.queryForList("select floor(p.created_at/3600000.0) as \"hour\",count(*) as total,count(case when a.decision<>'ALLOW' then 1 end) as flagged" + joined + " where p.created_at>=? group by floor(p.created_at/3600000.0) order by 1", hourlyStart)),
     Map.entry("signals", db.queryForList("select rule_id,count(*) as n from evidence group by rule_id order by n desc,rule_id")),
     Map.entry("segments", db.queryForList("select region,count(*) as n,count(case when decision<>'ALLOW' then 1 end) as flagged" + joined + " group by region order by region"))
   );
 }
 static boolean allowed(Map<String,Object> c,String actor){return c.get("assignee")==null||actor.equals("admin")||actor.equals(c.get("assignee"));}
 Map<String,Object> visible(String id,HttpServletRequest r){var c=ledger.row("select * from cases where id=?",id);if(!allowed(c,actor(r)))throw fail(403,"This case belongs to another analyst");return c;}
 @GetMapping("/cases") List<?> cases(HttpServletRequest r){return db.queryForList("select * from cases where (?='admin' or assignee is null or assignee=?) order by case when priority='HIGH' then 0 else 1 end,opened_at desc",actor(r),actor(r));}
 @GetMapping("/cases/{id}") Map<String,?> caseDetail(@PathVariable String id,HttpServletRequest r){var c=visible(id,r);String tx=c.get("tx").toString();var payment=detail(tx,r);
 return Map.of("record",c,"detail",payment,"related",db.queryForList("select "+cols+joined+" where p.account_id=(select account_id from payments where id=?) and p.id<>? order by p.created_at desc limit 10",tx,tx));}
 record CaseChange(int version,String assignee,String action,String note){}
 static final Map<String,List<String>> caseSteps=Map.of("OPEN",List.of("IN_REVIEW"),"IN_REVIEW",List.of("ESCALATED","FALSE_POSITIVE","CONFIRMED_SUSPICIOUS"),"ESCALATED",List.of("FALSE_POSITIVE","CONFIRMED_SUSPICIOUS"),"FALSE_POSITIVE",List.of("CLOSED"),"CONFIRMED_SUSPICIOUS",List.of("CLOSED"));
 @PostMapping("/cases/{id}/{op:assign|actions}") @Transactional
 public void caseAction(@PathVariable String id,@PathVariable String op,@RequestBody CaseChange input,HttpServletRequest r){
 ledger.lock();var c=visible(id,r);String user=actor(r);
 if(((Number)c.get("version")).intValue()!=input.version)throw fail(409,"Case changed. Refresh and try again.");
 if("CLOSED".equals(c.get("status")))throw fail(409,"Case already closed");
 String kind,note=Objects.toString(input.note,"").trim();check(note.length()<=300,"Note exceeds 300 characters");
 if(op.equals("assign")){check(one(input.assignee,"analyst","reviewer","admin"),"Unknown assignee");if(!user.equals(input.assignee))admin(r);
 db.update("update cases set assignee=?,version=version+1 where id=?",input.assignee,id);kind="CASE_ASSIGNED";note=input.assignee;}
 else {if(!user.equals("admin")&&!user.equals(c.get("assignee")))throw fail(403,"Claim this case before taking action");
 check(!note.isBlank(),"Enter an investigation note");if(!"NOTE".equals(input.action)&&!caseSteps.getOrDefault(c.get("status"),List.of()).contains(input.action))throw fail(409,"Invalid case transition");
 db.update("update cases set status=?,version=version+1 where id=?","NOTE".equals(input.action)?c.get("status"):input.action,id);kind="CASE_"+input.action;}
 ledger.event(c.get("tx").toString(),kind,user,note,System.currentTimeMillis());
 }
 @GetMapping("/rules") Map<String,?> rules(){return Map.of("version",ledger.version(),"review",risk.review,"decline",80,"items",db.queryForList("select * from rules order by id"),"audit",db.queryForList("select * from events where kind='RULE_UPDATED' order by seq desc limit 30"));}
 record RuleChange(String id,Boolean enabled,int weight,int version){}
 @PostMapping("/rules") @Transactional public void rule(@RequestBody RuleChange c,HttpServletRequest r){admin(r);ledger.lock();check(c.enabled!=null&&c.weight>0&&c.weight<=100,"Weight must be 1–100");
 if(c.version!=ledger.version())throw fail(409,"Ruleset changed. Refresh and try again.");
 var old=ledger.row("select * from rules where id=?",c.id);long now=System.currentTimeMillis();
 db.update("update rules set enabled=?,weight=?,changed_at=? where id=?",c.enabled,c.weight,now,c.id);db.update("update engine_lock set version=version+1 where id=1");
 ledger.event(null,"RULE_UPDATED",actor(r),"v"+ledger.version()+" "+c.id+" "+old.get("weight")+"/"+old.get("enabled")+" -> "+c.weight+"/"+c.enabled,now);}
 @GetMapping("/analytics/evaluation") Map<String,?> eval(){return Map.of("benchmark",risk.evaluation(ledger.weights()),"version",ledger.version(),"outcomes",db.queryForList("select kind,count(*) as n from events where kind in ('CASE_FALSE_POSITIVE','CASE_CONFIRMED_SUSPICIOUS') group by kind"));}
 @PostMapping("/simulator/scenarios/{scenario}/run") Map<String,?> run(@PathVariable String scenario,HttpServletRequest r){return Map.of("ids",ledger.simulate(scenario,actor(r),System.currentTimeMillis()));}
 record Reset(String confirmation){}
 @PostMapping("/simulator/reset") @Transactional public void reset(@RequestBody Reset input,HttpServletRequest r){admin(r);check("RESET DEMO".equals(input.confirmation),"Confirmation required");ledger.lock();
 db.update("delete from events where tx is not null");for(String t:List.of("cases","evidence","assessments","payments","instruments","beneficiaries","accounts"))db.update("delete from "+t);
 ledger.event(null,"DEMO_RESET",actor(r),"Synthetic ledger cleared",System.currentTimeMillis());}
}
@Component
class DemoSeed implements ApplicationRunner {
 final Ledger ledger;final JdbcTemplate db;
 DemoSeed(Ledger ledger, JdbcTemplate db){this.ledger=ledger;this.db=db;}
 @Transactional public void run(ApplicationArguments args){ledger.lock();if(!"true".equalsIgnoreCase(System.getenv().getOrDefault("FG_SEED","true")) || db.queryForObject("select count(*) from events",Integer.class)>0)return;
 long now=System.currentTimeMillis();for(int i=0;i<32;i++){String scenario=i%3==0?Ledger.scenarios.get(1+(i/3)%(Ledger.scenarios.size()-1)):"normal";ledger.simulate(scenario,"demo-seed",now-(32-i)*2400000L);}
 }
}



