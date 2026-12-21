package io.fraudguard;

import jakarta.servlet.http.HttpServletRequest;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping({"/api"})
public class ConsoleApi {
   final Ledger ledger;
   final JdbcTemplate db;
   final Risk risk;
   final LiveDemo live;
   final Sessions sessions;
   final SecurityPolicy policy;
   final DatabaseReadiness readiness;
   final AuditChain audit;
   final EncryptedBackups backups;
   final SecurityAlerts alerts;
   static final String joined = " from payments p join assessments a on p.id=a.tx ";
   static final String cols = "p.id,p.account_id,p.instrument_id,p.beneficiary,p.device,p.region,p.amount,p.currency,p.state,p.created_at,a.score,a.band,a.decision,a.version";
   private volatile boolean initialized;
   static final Map caseSteps = Map.of("OPEN", List.of("IN_REVIEW"), "IN_REVIEW", List.of("ESCALATED", "FALSE_POSITIVE", "CONFIRMED_SUSPICIOUS"), "ESCALATED", List.of("FALSE_POSITIVE", "CONFIRMED_SUSPICIOUS"), "FALSE_POSITIVE", List.of("CLOSED"), "CONFIRMED_SUSPICIOUS", List.of("CLOSED"));

   ConsoleApi(Ledger ledger, JdbcTemplate db, Risk risk, LiveDemo live, Sessions sessions, SecurityPolicy policy, DatabaseReadiness readiness, AuditChain audit, EncryptedBackups backups, SecurityAlerts alerts) {
      this.live = live;
      this.ledger = ledger;
      this.db = db;
      this.risk = risk;
      this.sessions = sessions;
      this.policy = policy;
      this.readiness = readiness;
      this.audit = audit;
      this.backups = backups;
      this.alerts = alerts;
   }

   @EventListener({ApplicationReadyEvent.class})
   public void initialized() {
      this.initialized = true;
   }

   @GetMapping({"/live"})
   Map liveness() {
      return Map.of("live", true);
   }

   @GetMapping({"/ready"})
   ResponseEntity ready() {
      boolean writable = this.initialized && this.readiness.writable();
      return ResponseEntity.status(writable ? 200 : 503).body(Map.of("ready", writable, "databaseWritable", writable, "demo", this.sessions.demo(), "localDemoLogin", this.sessions.localDemoLogin()));
   }

   @GetMapping({"/system-health"})
   Map health() {
      boolean writable = this.readiness.writable();
      return !writable ? Map.of("api", "Online", "database", "Writes unavailable", "writable", false, "timestamp", System.currentTimeMillis()) : Map.of("api", "Online", "database", this.db.execute((org.springframework.jdbc.core.ConnectionCallback<String>) (c) -> c.getMetaData().getDatabaseProductName()), "writable", true, "latency", this.ledger.row("select coalesce(avg(latency_ms),0) as mean_ms,coalesce(max(latency_ms),0) as max_ms from payments"), "version", this.ledger.version(), "timestamp", System.currentTimeMillis());
   }

   @GetMapping({"/audit/integrity"})
   Map integrity(HttpServletRequest request) {
      Access.admin(request);
      Map<String, Object> result = this.audit.verify();
      if (!Boolean.TRUE.equals(result.get("valid"))) {
         this.alerts.report("Audit integrity verification failed");
      }

      return result;
   }

   @GetMapping({"/security/alerts"})
   List securityAlerts(HttpServletRequest request) {
      Access.admin(request);
      return this.alerts.recent();
   }

   @GetMapping({"/backups/status"})
   Map backupStatus(HttpServletRequest request) {
      Access.admin(request);
      return this.backups.status();
   }

   @PostMapping({"/backups/run"})
   Map backup(HttpServletRequest request) {
      Access.admin(request);
      Access.reauthenticated(request);
      return Map.of("file", this.backups.run());
   }

   @PostMapping({"/transactions"})
   Map create(@RequestBody Ledger.Payment body, HttpServletRequest r) {
      if ("ingestor".equals(Access.role(r)) || this.policy.demo() && Access.isAdmin(r)) {
         return Map.of("id", this.ledger.ingest(body, Access.actor(r)));
      } else {
         throw Access.fail(403, "Transaction ingestion permission required");
      }
   }

   static Map<String,Object> mask(Map<String,Object> row, HttpServletRequest request) {
      if (Access.isAdmin(request)) {
         return row;
      } else {
         LinkedHashMap<String, Object> copy = new LinkedHashMap(row);

         for(String field : List.of("account_id", "instrument_id", "beneficiary", "device")) {
            Object value = copy.get(field);
            if (value instanceof String) {
               String ref = (String)value;
               if (ref.length() > 4) {
                  String var10002 = ref.substring(ref.length() - 4);
                  copy.put(field, "***" + var10002);
               }
            }
         }

         return copy;
      }
   }

   static List<Map<String,Object>> mask(List<Map<String,Object>> rows, HttpServletRequest request) {
      return rows.stream().map((row) -> mask(row, request)).toList();
   }

   @GetMapping({"/transactions"})
   Map list(@RequestParam Map<String,String> q, HttpServletRequest request) {
      ArrayList<Object> args = new ArrayList();
      StringBuilder where = new StringBuilder(" where 1=1 ");

      for(Map.Entry entry : Map.of("status", "p.state", "riskBand", "a.band", "currency", "p.currency", "account", "p.account_id", "decision", "a.decision").entrySet()) {
         if (!((String)q.getOrDefault(entry.getKey(), "")).isBlank()) {
            where.append(" and " + (String)entry.getValue() + "=?");
            args.add(q.get(entry.getKey()));
         }
      }

      if (!((String)q.getOrDefault("q", "")).isBlank()) {
         String term = q.get("q").strip().toLowerCase(Locale.ROOT);
         Ledger.check(term.length() <= 64, "Search is limited to 64 characters");
         where.append(" and (position(? in lower(p.id))>0 or position(? in lower(p.account_id))>0)");
         args.add(term);
         args.add(term);
      }

      try {
         for(Map.Entry entry : Map.of("min", "p.amount>=", "max", "p.amount<=", "from", "p.created_at>=", "to", "p.created_at<=").entrySet()) {
            if (!((String)q.getOrDefault(entry.getKey(), "")).isBlank()) {
               where.append(" and " + (String)entry.getValue() + "?");
               args.add(Ledger.one((String)entry.getKey(), "from", "to") ? Long.valueOf((String)q.get(entry.getKey())) : new BigDecimal((String)q.get(entry.getKey())));
            }
         }

         int page = Integer.parseInt((String)q.getOrDefault("page", "0"));
         int size = Integer.parseInt((String)q.getOrDefault("size", "25"));
         Ledger.check(page >= 0 && page <= 1000000 && size > 0 && size <= 100, "Invalid page or size");
         int total = (Integer)this.db.queryForObject("select count(*) from payments p join assessments a on p.id=a.tx " + String.valueOf(where), Integer.class, args.toArray());
         String order = switch (q.getOrDefault("sort", "newest")) {
            case "newest" -> "p.created_at desc,p.id desc";
            case "oldest" -> "p.created_at,p.id";
            case "risk" -> "a.score desc,p.created_at desc,p.id desc";
            case "amount" -> "p.amount desc,p.created_at desc,p.id desc";
            default -> throw Access.fail(400, "Unknown sort order");
         };
         args.add(size);
         args.add(page * size);
         return Map.of("total", total, "items", mask(this.db.queryForList("select p.id,p.account_id,p.instrument_id,p.beneficiary,p.device,p.region,p.amount,p.currency,p.state,p.created_at,a.score,a.band,a.decision,a.version from payments p join assessments a on p.id=a.tx " + String.valueOf(where) + " order by " + order + " limit ? offset ?", args.toArray()), request));
      } catch (NumberFormatException var8) {
         throw Access.fail(400, "Invalid numeric filter");
      }
   }

   @GetMapping({"/transactions/{id}/risk-assessment"})
   Map assessment(@PathVariable String id) {
      return Map.of("assessment", this.ledger.row("select * from assessments where tx=?", id), "evidence", this.db.queryForList("select * from evidence where tx=? order by weight desc", new Object[]{id}));
   }

   @GetMapping({"/transactions/{id}"})
   @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
   public Map detail(@PathVariable String id, HttpServletRequest req) {
      List<Map<String, Object>> c = this.db.queryForList("select * from cases where tx=?", new Object[]{id});
      boolean visible = c.isEmpty() || allowed((Map)c.get(0), Access.actor(req), Access.isAdmin(req));
      return Map.of("payment", mask(this.ledger.row("select p.id,p.account_id,p.instrument_id,p.beneficiary,p.device,p.region,p.amount,p.currency,p.state,p.created_at,a.score,a.band,a.decision,a.version from payments p join assessments a on p.id=a.tx  where p.id=?", id), req), "risk", this.assessment(id), "caseId", visible && !c.isEmpty() ? ((Map)c.get(0)).get("id") : "", "events", this.ledger.revealEvents(this.db.queryForList("select * from events where tx=?" + (visible ? "" : " and kind not like 'CASE_%'") + " order by seq", new Object[]{id})));
   }

   @PostMapping({"/transactions/{id}/state"})
   void transition(@PathVariable String id, @RequestBody Change c, HttpServletRequest r) {
      Access.admin(r);
      Access.reauthenticated(r);
      Ledger.check(c.state != null, "Select a payment state");
      this.ledger.transition(id, c.state, Access.actor(r));
   }

   @GetMapping({"/risk/overview"})
   @Transactional(
      readOnly = true,
      isolation = Isolation.REPEATABLE_READ
   )
   public Map overview(HttpServletRequest request) {
      this.live.observe();
      long now = System.currentTimeMillis();
      long recentStart = (now / 10000L - 29L) * 10000L;
      long hourlyStart = (now / 3600000L - 23L) * 3600000L;
      String user = Access.actor(request);
      boolean admin = Access.isAdmin(request);
      String visible = " (?=true or c.assignee is null or c.assignee=?) ";
      String active = " from cases c where c.status<>'CLOSED' and " + visible;
      return Map.ofEntries(
         Map.entry("workload", this.ledger.row("""
            select count(case when c.assignee is null then 1 end) as unassigned,
                   count(case when c.status='OPEN' then 1 end) as waiting,
                   count(case when c.status in ('IN_REVIEW','ESCALATED') then 1 end) as pending,
                   count(case when c.status in ('FALSE_POSITIVE','CONFIRMED_SUSPICIOUS') then 1 end) as resolved
            """ + active, admin, user)),
         Map.entry("priority", mask(db.queryForList("select " + cols + ",c.id as case_id,c.assignee,c.status as case_status"
            + joined + "join cases c on c.tx=p.id where c.status in ('OPEN','IN_REVIEW','ESCALATED') and "
            + visible + " order by a.score desc,p.created_at desc,p.id desc limit 6", admin, user), request)),
         Map.entry("recentSignals", db.queryForList("select e.rule_id,count(*) as n from evidence e join payments p on p.id=e.tx where p.created_at>=? group by e.rule_id order by n desc,e.rule_id", now-86400000L)),
         Map.entry("decisions", db.queryForList("select c.id,e.kind,e.actor,e.at_ms from events e join cases c on c.tx=e.tx where e.kind in ('CASE_CONFIRMED_SUSPICIOUS','CASE_FALSE_POSITIVE') and "
            + visible + " order by e.seq desc limit 5", admin, user)),
         Map.entry("asOf", now), Map.entry("simulationEnabled", this.live.enabled()), Map.entry("recent", this.db.queryForList("select floor(p.created_at/10000.0) as bucket,count(*) as total,count(case when a.decision<>'ALLOW' then 1 end) as flagged from payments p join assessments a on p.id=a.tx  where p.created_at>=? group by floor(p.created_at/10000.0) order by 1", new Object[]{recentStart})), Map.entry("counts", this.ledger.row("select count(*) as total,count(case when decision<>'ALLOW' then 1 end) as flagged,count(case when decision='DECLINE' then 1 end) as declines from assessments")), Map.entry("queue", (Integer)this.db.queryForObject("select count(*) from cases where status<>'CLOSED' and (?=true or assignee is null or assignee=?)", Integer.class, new Object[]{Access.isAdmin(request), user})), Map.entry("bands", this.db.queryForList("select band,count(*) as n from assessments group by band")), Map.entry("alerts", mask(this.db.queryForList("select p.id,p.account_id,p.instrument_id,p.beneficiary,p.device,p.region,p.amount,p.currency,p.state,p.created_at,a.score,a.band,a.decision,a.version from payments p join assessments a on p.id=a.tx  where a.decision<>'ALLOW' order by p.created_at desc,p.id desc limit 6"), request)), Map.entry("latest", mask(this.db.queryForList("select p.id,p.account_id,p.instrument_id,p.beneficiary,p.device,p.region,p.amount,p.currency,p.state,p.created_at,a.score,a.band,a.decision,a.version from payments p join assessments a on p.id=a.tx  order by p.created_at desc,p.id desc limit 8"), request)), Map.entry("trends", this.db.queryForList("select floor(p.created_at/3600000.0) as \"hour\",count(*) as total,count(case when a.decision<>'ALLOW' then 1 end) as flagged from payments p join assessments a on p.id=a.tx  where p.created_at>=? group by floor(p.created_at/3600000.0) order by 1", new Object[]{hourlyStart})), Map.entry("signals", this.db.queryForList("select rule_id,count(*) as n from evidence group by rule_id order by n desc,rule_id")), Map.entry("segments", this.db.queryForList("select region,count(*) as n,count(case when decision<>'ALLOW' then 1 end) as flagged from payments p join assessments a on p.id=a.tx  group by region order by region")));
   }

   static boolean allowed(Map c, String actor, boolean administrator) {
      return c.get("assignee") == null || administrator || actor.equals(c.get("assignee"));
   }

   Map visible(String id, HttpServletRequest r) {
      Map<String, Object> c = this.ledger.row("select * from cases where id=?", id);
      if (!allowed(c, Access.actor(r), Access.isAdmin(r))) {
         throw Access.fail(403, "This case belongs to another analyst");
      } else {
         return c;
      }
   }

   @GetMapping({"/cases"})
   List cases(HttpServletRequest r) {
      return this.db.queryForList("select * from cases where (?=true or assignee is null or assignee=?) order by case when priority='HIGH' then 0 else 1 end,opened_at desc", new Object[]{Access.isAdmin(r), Access.actor(r)});
   }

   @GetMapping({"/cases/{id}"})
   @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
   public Map caseDetail(@PathVariable String id, HttpServletRequest r) {
      Map<String, Object> c = this.visible(id, r);
      String tx = c.get("tx").toString();
      Map<String, ?> payment = this.detail(tx, r);
      return Map.of("record", c, "detail", payment, "related", mask(this.db.queryForList("select p.id,p.account_id,p.instrument_id,p.beneficiary,p.device,p.region,p.amount,p.currency,p.state,p.created_at,a.score,a.band,a.decision,a.version from payments p join assessments a on p.id=a.tx  where p.account_id=(select account_id from payments where id=?) and p.id<>? order by p.created_at desc limit 10", new Object[]{tx, tx}), r));
   }

   @PostMapping({"/cases/{id}/{op:assign|actions}"})
   @Transactional
   public void caseAction(@PathVariable String id, @PathVariable String op, @RequestBody CaseChange input, HttpServletRequest r) {
      this.ledger.lock();
      Map<String, Object> c = this.visible(id, r);
      String user = Access.actor(r);
      if (((Number)c.get("version")).intValue() != input.version) {
         throw Access.fail(409, "Case changed. Refresh and try again.");
      } else if ("CLOSED".equals(c.get("status"))) {
         throw Access.fail(409, "Case already closed");
      } else {
         String note = Objects.toString(input.note, "").trim();
         Ledger.check(note.length() <= 300, "Note exceeds 300 characters");
         Ledger.check(!Ledger.containsCardLikeNumber(note), "Do not enter payment card numbers in notes");
         String kind;
         if (op.equals("assign")) {
            Ledger.check(this.sessions.exists(input.assignee), "Unknown assignee");
            if (!user.equals(input.assignee)) {
               Access.admin(r);
            }

            this.db.update("update cases set assignee=?,version=version+1 where id=?", new Object[]{input.assignee, id});
            kind = "CASE_ASSIGNED";
            note = input.assignee;
         } else {
            if (!Access.isAdmin(r) && !user.equals(c.get("assignee"))) {
               throw Access.fail(403, "Claim this case before taking action");
            }

            Ledger.check(input.action != null, "Select an investigation action");
            Ledger.check(!note.isBlank(), "Enter an investigation note");
            if (!"NOTE".equals(input.action) && !((List)caseSteps.getOrDefault(c.get("status"), List.of())).contains(input.action)) {
               throw Access.fail(409, "Invalid case transition");
            }

            this.db.update("update cases set status=?,version=version+1 where id=?", new Object[]{"NOTE".equals(input.action) ? c.get("status") : input.action, id});
            kind = "CASE_" + input.action;
         }

         long at = System.currentTimeMillis();
         this.ledger.event(c.get("tx").toString(), kind, user, note, at);
         this.audit.snapshot("CASE_STATE_COMMITTED", id, user, at);
      }
   }

   @GetMapping({"/rules"})
   Map rules() {
      return Map.of("version", this.ledger.version(), "review", this.risk.review, "decline", 80, "items", this.db.queryForList("select * from rules order by id"), "audit", this.ledger.revealEvents(this.db.queryForList("select * from events where kind like 'RULE_%' order by seq desc limit 30")), "proposals", this.db.queryForList("select * from rule_proposals order by proposed_at desc,id desc limit 50"));
   }

   @PostMapping({"/rules"})
   @Transactional
   public Map rule(@RequestBody RuleChange c, HttpServletRequest r) {
      Access.admin(r);
      Access.reauthenticated(r);
      this.ledger.lock();
      Ledger.check(c.enabled != null && c.weight > 0 && c.weight <= 100, "Weight must be 1-100");
      if (c.version != this.ledger.version()) {
         throw Access.fail(409, "Ruleset changed. Refresh and try again.");
      } else {
         this.ledger.row("select id from rules where id=?", c.id);
         if ((Integer)this.db.queryForObject("select count(*) from rule_proposals where rule_id=? and status='PENDING'", Integer.class, new Object[]{c.id}) > 0) {
            throw Access.fail(409, "A proposal for this rule is already pending");
         } else {
            String id = Ledger.id("RP-");
            long now = System.currentTimeMillis();
            this.db.update("insert into rule_proposals(id,rule_id,enabled,weight,base_version,proposed_by,proposed_at,status) values(?,?,?,?,?,?,?,'PENDING')", new Object[]{id, c.id, c.enabled, c.weight, c.version, Access.actor(r), now});
            this.ledger.event((String)null, "RULE_PROPOSED", Access.actor(r), id + " " + c.id + " enabled=" + c.enabled + " weight=" + c.weight, now);
            this.audit.snapshot("RULE_PROPOSAL_COMMITTED", id, Access.actor(r), now);
            return Map.of("id", id);
         }
      }
   }

   @PostMapping({"/rules/proposals/{id}/decision"})
   @Transactional
   public void decide(@PathVariable String id, @RequestBody RuleDecision decision, HttpServletRequest r) {
      if (!"reviewer".equals(Access.role(r)) && !Access.isAdmin(r)) {
         throw Access.fail(403, "Reviewer or administrator access required");
      } else {
         Access.reauthenticated(r);
         this.ledger.lock();
         Map<String, Object> proposal = this.ledger.row("select * from rule_proposals where id=?", id);
         if (Access.actor(r).equals(proposal.get("proposed_by"))) {
            throw Access.fail(403, "A second individual must decide this proposal");
         } else if (!"PENDING".equals(proposal.get("status"))) {
            throw Access.fail(409, "Proposal already decided");
         } else {
            long now = System.currentTimeMillis();
            boolean stale = ((Number)proposal.get("base_version")).intValue() != this.ledger.version();
            String status = decision.approve ? (stale ? "STALE" : "APPROVED") : "REJECTED";
            this.db.update("update rule_proposals set status=?,decided_by=?,decided_at=? where id=?", new Object[]{status, Access.actor(r), now, id});
            if (status.equals("APPROVED")) {
               this.db.update("update rules set enabled=?,weight=?,changed_at=? where id=?", new Object[]{proposal.get("enabled"), proposal.get("weight"), now, proposal.get("rule_id")});
               this.db.update("update engine_lock set version=version+1 where id=1");
               this.ledger.event((String)null, "RULE_UPDATED", Access.actor(r), id + " " + String.valueOf(proposal.get("rule_id")) + " version " + this.ledger.version(), now);
               this.audit.snapshot("RULE_STATE_COMMITTED", proposal.get("rule_id").toString(), Access.actor(r), now);
            } else {
               this.ledger.event((String)null, "RULE_" + status, Access.actor(r), id, now);
            }

            this.audit.snapshot("RULE_PROPOSAL_COMMITTED", id, Access.actor(r), now);
         }
      }
   }

   @GetMapping({"/analytics/evaluation"})
   Map eval() {
      return Map.of("benchmark", this.risk.evaluation(this.ledger.weights()), "version", this.ledger.version(), "outcomes", this.db.queryForList("select kind,count(*) as n from events where kind in ('CASE_FALSE_POSITIVE','CASE_CONFIRMED_SUSPICIOUS') group by kind"));
   }

   @PostMapping({"/simulator/scenarios/{scenario}/run"})
   Map run(@PathVariable String scenario, HttpServletRequest r) {
      if (!this.policy.demo()) {
         throw Access.fail(403, "Simulation is available only in demo mode");
      } else {
         return Map.of("ids", this.ledger.simulate(scenario, Access.actor(r), System.currentTimeMillis()));
      }
   }

   @PostMapping({"/simulator/reset"})
   @Transactional
   public void reset(@RequestBody Reset input, HttpServletRequest r) {
      Access.admin(r);
      Access.reauthenticated(r);
      if (!this.policy.demo()) {
         throw Access.fail(403, "Reset is available only in demo mode");
      } else {
         Ledger.check("RESET DEMO".equals(input.confirmation), "Confirmation required");
         this.ledger.lock();
         this.db.update("delete from events where tx is not null");

         for(String t : List.of("cases", "evidence", "assessments", "payments", "instruments", "beneficiaries", "accounts")) {
            this.db.update("delete from " + t);
         }

         this.ledger.event((String)null, "DEMO_RESET", Access.actor(r), "Synthetic ledger cleared", System.currentTimeMillis());
      }
   }

   static record Change(String state) {
   }

   static record CaseChange(int version, String assignee, String action, String note) {
   }

   static record RuleChange(String id, Boolean enabled, int weight, int version) {
   }

   static record RuleDecision(boolean approve) {
   }

   static record Reset(String confirmation) {
   }
}
