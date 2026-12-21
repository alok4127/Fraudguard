package io.fraudguard;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Component
class AuditChain {
   private final JdbcTemplate db;
   private final byte[] key;

   AuditChain(JdbcTemplate db, SecurityPolicy policy) {
      this.db = db;
      this.key = policy.auditKey();
   }

   void append(String tx, String kind, String actor, String note, long at) {
      Map<String, Object> anchor = this.db.queryForMap("select sequence_no,entry_mac from audit_anchor where id=1 for update");
      long sequence = ((Number)anchor.get("sequence_no")).longValue() + 1L;
      String previous = (String)anchor.get("entry_mac");
      String signature = this.sign(sequence, tx, kind, actor, note, at, previous);
      this.db.update("insert into audit_chain values(?,?,?,?,?,?,?,?)", new Object[]{sequence, tx, kind, actor, note, at, previous, signature});
      this.db.update("update audit_anchor set sequence_no=?,entry_mac=? where id=1", new Object[]{sequence, signature});
   }

   @Transactional(
      readOnly = true,
      isolation = Isolation.REPEATABLE_READ
   )
   public Map verify() {
      long sequence = 0L;
      String previous = "";
      List<Map<String, Object>> records = this.db.queryForList("select * from audit_chain order by sequence_no");
      Map<Event, Integer> expectedEvents = new HashMap();
      Map<String, String> expectedAssessments = new HashMap();
      Map<String, Map<String, String>> expectedState = new HashMap();

      for(Map row : records) {
         long number = ((Number)row.get("sequence_no")).longValue();
         String expected = this.sign(number, (String)row.get("tx"), (String)row.get("kind"), (String)row.get("actor"), (String)row.get("note"), ((Number)row.get("at_ms")).longValue(), previous);
         if (number != ++sequence || !previous.equals(row.get("previous_mac")) || !same(expected, (String)row.get("entry_mac"))) {
            return Map.of("valid", false, "entries", sequence - 1L);
         }

         previous = expected;
         String tx = (String)row.get("tx");
         String kind = (String)row.get("kind");
         String note = (String)row.get("note");
         if ("DEMO_RESET".equals(kind) && tx == null) {
            expectedEvents.keySet().removeIf((eventx) -> eventx.tx() != null);
            expectedAssessments.clear();
            expectedState.remove("CASE_STATE_COMMITTED");
         }

         if ("ASSESSMENT_COMMITTED".equals(kind)) {
            expectedAssessments.put(tx, note);
         } else if (snapshotQuery(kind) != null) {
            String[] parts = note.split(" ", 2);
            if (parts.length != 2) {
               return Map.of("valid", false, "entries", sequence, "reason", "Invalid signed state");
            }

            ((Map)expectedState.computeIfAbsent(kind, (ignored) -> new HashMap())).put(parts[0], parts[1]);
         } else if (note.startsWith("v1:")) {
            expectedEvents.merge(new Event(tx, kind, (String)row.get("actor"), note, ((Number)row.get("at_ms")).longValue()), 1, Integer::sum);
         }
      }

      Map<String, Object> anchor = this.db.queryForMap("select sequence_no,entry_mac from audit_anchor where id=1");
      boolean chainValid = sequence == ((Number)anchor.get("sequence_no")).longValue() && same(previous, (String)anchor.get("entry_mac"));
      if (!chainValid) {
         return Map.of("valid", false, "entries", sequence, "reason", "Audit chain head differs");
      } else {
         Map<Event, Integer> actualEvents = new HashMap();

         for(Map row : this.db.queryForList("select tx,kind,actor,note_cipher,at_ms from events where note_cipher is not null")) {
            Event event = new Event((String)row.get("tx"), (String)row.get("kind"), (String)row.get("actor"), (String)row.get("note_cipher"), ((Number)row.get("at_ms")).longValue());
            actualEvents.merge(event, 1, Integer::sum);
         }

         if (!expectedEvents.equals(actualEvents)) {
            return Map.of("valid", false, "entries", sequence, "reason", "Authenticated event history differs");
         } else {
            for(Map row : this.db.queryForList("select tx,decision,score,version,review_threshold,decline_threshold,band from assessments")) {
               String tx = (String)row.get("tx");
               if (expectedAssessments.containsKey(tx)) {
                  int score = ((Number)row.get("score")).intValue();
                  int review = ((Number)row.get("review_threshold")).intValue();
                  int decline = ((Number)row.get("decline_threshold")).intValue();
                  String var10000 = String.valueOf(row.get("decision"));
                  String snapshot = var10000 + " score=" + score + " version=" + String.valueOf(row.get("version")) + " review=" + review;
                  String band = score >= decline ? "HIGH" : (score >= review ? "ELEVATED" : "LOW");
                  String decision = score >= decline ? "DECLINE" : (score >= review ? "REVIEW" : "ALLOW");
                  if (!Objects.equals(expectedAssessments.remove(tx), snapshot) || decline != 80 || !band.equals(row.get("band")) || !decision.equals(row.get("decision"))) {
                     return Map.of("valid", false, "entries", sequence, "reason", "Fraud decision differs from its signed snapshot");
                  }
               }
            }

            if (!expectedAssessments.isEmpty()) {
               return Map.of("valid", false, "entries", sequence, "reason", "Signed fraud decision missing");
            } else {
               for(Map.Entry entry : expectedState.entrySet()) {
                  Map<String, String> states = (Map)entry.getValue();

                  for(Map row : this.db.queryForList(snapshotQuery((String)entry.getKey()))) {
                     String id = (String)row.get("id");
                     if (states.containsKey(id) && !Objects.equals(states.remove(id), stateDigest(row))) {
                        return Map.of("valid", false, "entries", sequence, "reason", "Signed administrative or case state differs");
                     }
                  }

                  if (!states.isEmpty()) {
                     return Map.of("valid", false, "entries", sequence, "reason", "Signed administrative or case state missing");
                  }
               }

               return Map.of("valid", true, "entries", sequence);
            }
         }
      }
   }

   void snapshot(String kind, String id, String actor, long at) {
      String query = snapshotQuery(kind);
      if (query == null) {
         throw new IllegalArgumentException("Unknown audit snapshot");
      } else {
         String tx = "CASE_STATE_COMMITTED".equals(kind) ? (String)this.db.queryForObject("select tx from cases where id=?", String.class, new Object[]{id}) : null;
         this.append(tx, kind, actor, id + " " + stateDigest(this.db.queryForMap(query + " where id=?", new Object[]{id})), at);
      }
   }

   private static String snapshotQuery(String kind) {
      String var10000;
      switch (kind) {
         case "RULE_STATE_COMMITTED" -> var10000 = "select id,enabled,weight,changed_at from rules";
         case "RULE_PROPOSAL_COMMITTED" -> var10000 = "select id,rule_id,enabled,weight,base_version,proposed_by,proposed_at,status,decided_by,decided_at from rule_proposals";
         case "CASE_STATE_COMMITTED" -> var10000 = "select id,tx,status,priority,assignee,opened_at,version from cases";
         default -> var10000 = null;
      }

      return var10000;
   }

   private static String stateDigest(Map row) {
      StringBuilder canonical = new StringBuilder();
      row.values().forEach((value) -> {
         String field = Objects.toString(value, (String)null);
         canonical.append(field == null ? "-1:" : field.length() + ":" + field);
      });
      return Ledger.hash(canonical.toString());
   }

   private static boolean same(String left, String right) {
      return MessageDigest.isEqual(left.getBytes(StandardCharsets.UTF_8), right.getBytes(StandardCharsets.UTF_8));
   }

   private String sign(long sequence, String tx, String kind, String actor, String note, long at, String previous) {
      try {
         Mac mac = Mac.getInstance("HmacSHA256");
         mac.init(new SecretKeySpec(this.key, "HmacSHA256"));

         for(String value : new String[]{Long.toString(sequence), tx, kind, actor, note, Long.toString(at), previous}) {
            String field = value == null ? "-1:" : value.length() + ":" + value;
            mac.update(field.getBytes(StandardCharsets.UTF_8));
         }

         return HexFormat.of().formatHex(mac.doFinal());
      } catch (GeneralSecurityException error) {
         throw new IllegalStateException(error);
      }
   }

   private static record Event(String tx, String kind, String actor, String cipher, long at) {
   }
}
