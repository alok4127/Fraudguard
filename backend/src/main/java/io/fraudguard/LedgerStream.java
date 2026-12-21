package io.fraudguard;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
class LedgerStream {
   private final ConcurrentHashMap<SseEmitter,jakarta.servlet.http.HttpSession> clients = new ConcurrentHashMap<>();
   private final JdbcTemplate database;
   private long sequence = -1L;
   private long nextHeartbeat;

   LedgerStream(JdbcTemplate database) {
      this.database = database;
   }

   @GetMapping(
      value = {"/api/stream"},
      produces = {"text/event-stream"}
   )
   SseEmitter subscribe(HttpServletRequest request, HttpServletResponse response) throws IOException {
      if (Access.actor(request) == null) {
         throw Access.fail(401, "Sign in first");
      } else {
         response.setHeader("X-Accel-Buffering", "no");
         SseEmitter client = new SseEmitter(600000L);
         Runnable remove = () -> this.clients.remove(client);
         client.onCompletion(remove);
         client.onError((error) -> remove.run());
         client.onTimeout(remove);
         client.send(SseEmitter.event().name("connected").data("ready"));
         this.clients.put(client, request.getSession(false));
         return client;
      }
   }

   @ExceptionHandler({IOException.class})
   void disconnected(IOException error, HttpServletResponse response) throws IOException {
      if (!response.isCommitted()) {
         throw error;
      }
   }

   @Scheduled(
      fixedDelay = 1000L
   )
   void notifyViewers() {
      if (!this.clients.isEmpty()) {
         long latest = (Long)this.database.queryForObject("select coalesce(max(seq),0) from events", Long.class);
         long now = System.currentTimeMillis();
         boolean changed = latest != this.sequence;
         if (changed || now >= this.nextHeartbeat) {
            this.nextHeartbeat = now + 12000L;
            this.sequence = latest;
            this.clients.forEach((client, session) -> {
               try {
                  if (session.getAttribute("actor") == null) {
                     this.clients.remove(client);
                     client.complete();
                     return;
                  }

                  client.send(SseEmitter.event().name(changed ? "ledger" : "heartbeat").data("sync"));
               } catch (IllegalStateException | IOException var5) {
                  this.clients.remove(client);
                  if (var5 instanceof IllegalStateException) client.complete();
               }

            });
         }
      }
   }
}
