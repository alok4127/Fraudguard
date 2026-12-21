package io.fraudguard;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class Ledger {
   final JdbcTemplate db;
   final Risk risk;
   final AuditChain audit;
   final RecordCrypto records;
   static final Map transitions = Map.of("AUTHORIZED", List.of("CAPTURED", "REVERSED"), "CAPTURED", List.of("SETTLED", "REVERSED"), "SETTLED", List.of("REFUNDED"));
   static final List scenarios = List.of("normal", "velocity-spike", "unusual-amount", "new-beneficiary", "repeated-failures", "region-change", "combined-risk");

   Ledger(JdbcTemplate db, Risk risk, AuditChain audit, RecordCrypto records) {
      this.db = db;
      this.risk = risk;
      this.audit = audit;
      this.records = records;
   }

   static String id(String prefix) {
      return prefix + UUID.randomUUID().toString().substring(0, 18);
   }

   static void check(boolean ok, String msg) {
      if (!ok) {
         throw Access.fail(400, msg);
      }
   }

   static boolean matches(String s, String pat) {
      return s != null && s.matches(pat);
   }

   static boolean one(String s, String... values) {
      return Arrays.asList(values).contains(s);
   }

   void lock() {
      this.db.queryForObject("select version from engine_lock where id=1 for update", Integer.class);
   }

   int version() {
      return (Integer)this.db.queryForObject("select version from engine_lock where id=1", Integer.class);
   }

   Map weights() {
      Map<String, Integer> m = new HashMap();
      this.db.query("select id,weight from rules where enabled=true", (org.springframework.jdbc.core.RowCallbackHandler) (r) -> m.put(r.getString(1), r.getInt(2)));
      return m;
   }

   Map row(String sql, Object... args) {
      List<Map<String, Object>> rows = this.db.queryForList(sql, args);
      if (rows.isEmpty()) {
         throw Access.fail(404, "Record unavailable");
      } else {
         return (Map)rows.get(0);
      }
   }

   void event(String tx, String kind, String actor, String note, long at) {
      String sealed = this.records.seal(note, tx, kind, actor, at);
      this.db.update("insert into events(tx,kind,actor,note,at_ms,note_cipher) values(?,?,?,?,?,?)", new Object[]{tx, kind, actor, "", at, sealed});
      this.audit.append(tx, kind, actor, sealed, at);
   }

   List<Map<String,Object>> revealEvents(List<Map<String,Object>> rows) {
      return this.records.reveal(rows);
   }

   static String hash(String value) {
      try {
         return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
      } catch (NoSuchAlgorithmException e) {
         throw new IllegalStateException(e);
      }
   }

   @Transactional
   public String ingest(Payment p, String actor) {
      this.lock();
      return this.insert(p, actor, System.currentTimeMillis());
   }

   String insert(Payment p, String actor, long now) {
      long start = System.nanoTime();
      check(matches(p.idempotencyKey, "[a-zA-Z0-9_-]{8,80}"), "Use an 8–80 character idempotency key");
      check(matches(p.account, "acct_[a-zA-Z0-9_-]{1,32}") && matches(p.beneficiary, "ben_[a-zA-Z0-9_-]{1,32}") && matches(p.device, "dev_[a-zA-Z0-9_-]{1,32}"), "Use synthetic acct_, ben_ and dev_ references");
      check(!containsCardLikeNumber(p.account) && !containsCardLikeNumber(p.beneficiary) && !containsCardLikeNumber(p.device) && safeIdempotencyKey(p.idempotencyKey), "Use synthetic references without card numbers");
      check(one(p.currency, "USD", "INR", "EUR", "GBP") && one(p.region, "APAC", "EMEA", "AMER") && one(p.issuer, "OK", "DECLINED", "TIMEOUT"), "Unknown currency, region or issuer response");
      check(matches(p.amount, "[0-9]{1,10}(\\.[0-9]{1,2})?"), "Amount must be a decimal string with up to two decimal places");
      BigDecimal amount = (new BigDecimal(p.amount)).setScale(2);
      check(amount.signum() > 0, "Amount must be positive");
      String fp = hash(String.join("|", p.account, p.beneficiary, p.device, p.region, amount.toPlainString(), p.currency, p.issuer));
      List<Map<String, Object>> existing = this.db.queryForList("select id,fingerprint from payments where idem=?", new Object[]{p.idempotencyKey});
      if (!existing.isEmpty()) {
         if (!fp.equals(((Map)existing.get(0)).get("fingerprint"))) {
            throw Access.fail(409, "Idempotency key reused with a different payment");
         } else {
            return ((Map)existing.get(0)).get("id").toString();
         }
      } else {
         String tx = id("TX-");
         String instrument = "tok_" + p.account.substring(5);
         this.db.update("insert into accounts(id,created_at) select ?,? where not exists(select 1 from accounts where id=?)", new Object[]{p.account, now, p.account});
         this.db.update("insert into instruments(id,account_id) select ?,? where not exists(select 1 from instruments where id=?)", new Object[]{instrument, p.account, instrument});
         this.db.update("insert into beneficiaries(id,created_at) select ?,? where not exists(select 1 from beneficiaries where id=?)", new Object[]{p.beneficiary, now, p.beneficiary});
         Map<String, Object> hist = this.row("select count(case when created_at>=? then 1 end) as velocity,count(case when beneficiary=? then 1 end) as known,avg(case when currency=? and state in ('SETTLED','CAPTURED','AUTHORIZED','REFUNDED') then amount end) as baseline from payments where account_id=? and created_at<=?", now - 300000L, p.beneficiary, p.currency, p.account, now);
         List<Map<String, Object>> last = this.db.queryForList("select device,region,created_at from payments where account_id=? and created_at<=? order by created_at desc,id desc limit 1", new Object[]{p.account, now});
         int declines = (Integer)this.db.queryForObject("select count(*) from events e join payments p on p.id=e.tx where p.account_id=? and e.kind='ISSUER_DECLINED' and e.at_ms between ? and ?", Integer.class, new Object[]{p.account, now - 600000L, now});
         BigDecimal base = hist.get("baseline") == null ? new BigDecimal(p.currency.equals("INR") ? "2000" : "100") : (BigDecimal)hist.get("baseline");
         Risk.Context c = new Risk.Context(((Number)hist.get("velocity")).intValue(), amount.divide(base, 8, RoundingMode.DOWN), declines, ((Number)hist.get("known")).intValue() == 0, !last.isEmpty() && !p.device.equals(((Map)last.get(0)).get("device")), !last.isEmpty() && !p.region.equals(((Map)last.get(0)).get("region")) && now - ((Number)((Map)last.get(0)).get("created_at")).longValue() <= 1800000L);
         Map<String, Integer> w = this.weights();
         int score = Risk.score(c, w);
         String decision = score >= 80 ? "DECLINE" : (score >= this.risk.review ? "REVIEW" : "ALLOW");
         String band = score >= 80 ? "HIGH" : (score >= this.risk.review ? "ELEVATED" : "LOW");
         String state = p.issuer.equals("TIMEOUT") ? "FAILED" : (!decision.equals("DECLINE") && !p.issuer.equals("DECLINED") ? "AUTHORIZED" : "DECLINED");
         this.db.update("insert into payments(id,idem,fingerprint,account_id,instrument_id,beneficiary,device,region,amount,currency,state,created_at) values(?,?,?,?,?,?,?,?,?,?,?,?)", new Object[]{tx, p.idempotencyKey, fp, p.account, instrument, p.beneficiary, p.device, p.region, amount, p.currency, state, now});
         this.db.update("insert into assessments values(?,?,?,?,?,?,?)", new Object[]{tx, score, band, decision, this.version(), this.risk.review, 80});

         for(Risk.Signal s : Risk.signals(c)) {
            if (w.containsKey(s.id())) {
               this.db.update("insert into evidence values(?,?,?,?,?,?)", new Object[]{tx, s.id(), s.observed(), s.threshold(), w.get(s.id()), s.explanation()});
            }
         }

         this.event(tx, "INITIATED", actor, "Payment received", now);
         this.event(tx, "RISK_ASSESSED", "engine", decision, now);
         this.audit.append(tx, "ASSESSMENT_COMMITTED", "engine", decision + " score=" + score + " version=" + this.version() + " review=" + this.risk.review, now);
         if (p.issuer.equals("DECLINED")) {
            this.event(tx, "ISSUER_DECLINED", "issuer", "Simulated issuer response", now);
         }

         this.event(tx, state, "engine", "Payment state", now);
         if (!decision.equals("ALLOW")) {
            String caseId = id("CS-");
            this.db.update("insert into cases(id,tx,status,priority,opened_at) values(?,?,'OPEN',?,?)", new Object[]{caseId, tx, band, now});
            this.event(tx, "CASE_OPENED", "engine", "Flagged for review", now);
            this.audit.snapshot("CASE_STATE_COMMITTED", caseId, "engine", now);
         }

         this.db.update("update payments set latency_ms=? where id=?", new Object[]{(System.nanoTime() - start) / 1000000L, tx});
         return tx;
      }
   }

   static boolean containsCardLikeNumber(String text) {
      return text != null && Pattern.compile("(?:[0-9][ -]?){13,19}").matcher(text).find();
   }

   static boolean safeIdempotencyKey(String key) {
      return matches(key, "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}") || matches(key, "sim_[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}") || !containsCardLikeNumber(key);
   }

   void move(String tx, String next, String actor, long at) {
      String current = this.row("select state from payments where id=?", tx).get("state").toString();
      if (!((List)transitions.getOrDefault(current, List.of())).contains(next)) {
         throw Access.fail(409, "Invalid payment transition");
      } else {
         this.db.update("update payments set state=? where id=?", new Object[]{next, tx});
         this.event(tx, next, actor, "Payment state", at);
      }
   }

   @Transactional
   public void transition(String tx, String next, String actor) {
      this.lock();
      this.move(tx, next, actor, System.currentTimeMillis());
   }

   @Transactional
   public List simulate(String scenario, String actor, long at) {
      check(scenarios.contains(scenario), "Unknown scenario");
      this.lock();
      String suffix = UUID.randomUUID().toString().substring(0, 8);
      String acc = "acct_" + suffix;
      ArrayList<String> ids = new ArrayList();
      int n = one(scenario, "velocity-spike", "combined-risk") ? 6 : (scenario.equals("repeated-failures") ? 4 : 2);

      for(int i = 0; i < n; ++i) {
         boolean last = i == n - 1;
         long time = at - (long)(n - 1 - i) * 1000L;
         String amt = last && one(scenario, "unusual-amount", "repeated-failures", "combined-risk") ? "8900.00" : String.valueOf(80 + Math.floorMod(suffix.hashCode() + i, 30));
         String issuer = scenario.equals("repeated-failures") && !last ? "DECLINED" : "OK";
         String var10003 = id("sim_");
         String var10005 = last && one(scenario, "velocity-spike", "new-beneficiary", "region-change", "combined-risk") ? "ben_new_" + suffix : "ben_market";
         String var10006 = last && one(scenario, "velocity-spike", "region-change", "combined-risk") ? "mobile" : "home";
         String tx = this.insert(new Payment(var10003, acc, var10005, "dev_" + var10006, last && scenario.equals("region-change") ? "EMEA" : "APAC", amt, "USD", issuer), actor, time);
         if (this.row("select state from payments where id=?", tx).get("state").equals("AUTHORIZED")) {
            this.move(tx, "CAPTURED", actor, time);
            this.move(tx, "SETTLED", actor, time);
         }

         ids.add(tx);
      }

      return ids;
   }

   public static record Payment(String idempotencyKey, String account, String beneficiary, String device, String region, String amount, String currency, String issuer) {
   }
}
