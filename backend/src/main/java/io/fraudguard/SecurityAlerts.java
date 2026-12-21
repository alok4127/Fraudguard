package io.fraudguard;

import tools.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpClient.Redirect;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse.BodyHandlers;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
class SecurityAlerts {
   private static final Logger LOG = LoggerFactory.getLogger(SecurityAlerts.class);
   private final JdbcTemplate db;
   private final URI endpoint;
   private final String token;
   private final ObjectMapper json;
   private final HttpClient http;
   private final ArrayDeque<Alert> fallback;

   SecurityAlerts(JdbcTemplate db, ObjectMapper json, @Value("${FG_ALERT_WEBHOOK_URL:}") String url, @Value("${FG_ALERT_WEBHOOK_TOKEN:}") String token) {
      this.http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5L)).followRedirects(Redirect.NEVER).build();
      this.fallback = new ArrayDeque();
      this.db = db;
      this.json = json;
      this.token = token;
      this.endpoint = url.isBlank() ? null : URI.create(url);
      if (this.endpoint == null && !token.isBlank()) {
         throw new IllegalStateException("Configure an alert webhook URL");
      } else if (this.endpoint != null && (!"https".equalsIgnoreCase(this.endpoint.getScheme()) || this.endpoint.getHost() == null || this.endpoint.getUserInfo() != null || this.endpoint.getFragment() != null || this.endpoint.getQuery() != null || token.length() < 32 || !token.matches("[A-Za-z0-9._~+/=-]+"))) {
         throw new IllegalStateException("Configure an HTTPS alert URL and separate high-entropy bearer token");
      }
   }

   synchronized void report(String message) {
      long now = System.currentTimeMillis();

      try {
         if ((Integer)this.db.queryForObject("select count(*) from security_alerts where message=? and at_ms>=?", Integer.class, new Object[]{message, now - 60000L}) > 0) {
            return;
         }

         this.db.update("insert into security_alerts(id,at_ms,message,attempts,next_attempt) values(?,?,?,0,?)", new Object[]{UUID.randomUUID().toString(), now, message, now});
      } catch (RuntimeException var5) {
         if (this.fallback.stream().anyMatch((a) -> a.message().equals(message) && now - a.at() < 60000L)) {
            return;
         }

         if (this.fallback.size() >= 50) {
            this.fallback.removeLast();
         }

         this.fallback.addFirst(new Alert(now, message, "pending persistence"));
      }

      LOG.warn("Security alert: {}", message);
   }

   synchronized List recent() {
      List<Alert> alerts = new ArrayList(this.fallback);

      try {
         alerts.addAll(this.db.query("select at_ms,message,delivered_at,attempts from security_alerts order by at_ms desc limit 50", (rs, n) -> new Alert(rs.getLong(1), rs.getString(2), rs.getObject(3) != null ? "delivered" : (this.endpoint == null ? "local only" : (rs.getInt(4) > 0 ? "retry pending" : "queued")))));
      } catch (RuntimeException var3) {
         LOG.warn("Security alert database unavailable");
      }

      return alerts.stream().sorted(Comparator.comparingLong(Alert::at).reversed()).limit(50L).toList();
   }

   @Scheduled(
      initialDelay = 15000L,
      fixedDelay = 15000L
   )
   void dispatch() {
      try {
         this.flushFallback();
         if (this.endpoint == null) {
            return;
         }

         this.deliverDue((id, at, message) -> {
            String body = this.json.writeValueAsString(Map.of("id", id, "at", at, "message", message, "source", "FraudGuard"));
            HttpRequest request = HttpRequest.newBuilder(this.endpoint).timeout(Duration.ofSeconds(10L)).header("Authorization", "Bearer " + this.token).header("Content-Type", "application/json").header("Idempotency-Key", id).POST(BodyPublishers.ofString(body)).build();
            int status = this.http.send(request, BodyHandlers.discarding()).statusCode();
            return status >= 200 && status < 300;
         });
      } catch (RuntimeException var2) {
         LOG.warn("Security notification queue temporarily unavailable");
      }

   }

   private synchronized void flushFallback() {
      while(!this.fallback.isEmpty()) {
         Alert alert = (Alert)this.fallback.getLast();
         this.db.update("insert into security_alerts(id,at_ms,message,attempts,next_attempt) values(?,?,?,0,?)", new Object[]{UUID.randomUUID().toString(), alert.at(), alert.message(), System.currentTimeMillis()});
         this.fallback.removeLast();
      }

   }

   void deliverDue(Sender sender) {
      long now = System.currentTimeMillis();

      for(Map item : this.db.queryForList("select id,at_ms,message,attempts from security_alerts where delivered_at is null and next_attempt<=? order by at_ms limit 10", new Object[]{now})) {
         String id = (String)item.get("id");
         boolean delivered = false;

         try {
            delivered = sender.send(id, ((Number)item.get("at_ms")).longValue(), (String)item.get("message"));
         } catch (InterruptedException var11) {
            Thread.currentThread().interrupt();
            return;
         } catch (Exception var12) {
            LOG.warn("Security notification delivery failed; will retry");
         }

         if (delivered) {
            this.db.update("update security_alerts set delivered_at=? where id=?", new Object[]{System.currentTimeMillis(), id});
         } else {
            int attempts = Math.min(30, ((Number)item.get("attempts")).intValue() + 1);
            long delay = Math.min(3600000L, 15000L * (1L << Math.min(attempts, 8)));
            this.db.update("update security_alerts set attempts=?,next_attempt=? where id=?", new Object[]{attempts, System.currentTimeMillis() + delay, id});
         }
      }

   }

   static record Alert(long at, String message, String delivery) {
   }

   @FunctionalInterface
   interface Sender {
      boolean send(String id, long at, String message) throws Exception;
   }
}
