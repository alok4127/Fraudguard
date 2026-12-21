package io.fraudguard;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.server.ResponseStatusException;

@Component
class Access extends OncePerRequestFilter {
   private final Map<String, Window> windows = new HashMap<>();
   private final SecurityPolicy policy;
   private final SecurityAlerts alerts;

   Access(SecurityPolicy policy, SecurityAlerts alerts) {
      this.policy = policy;
      this.alerts = alerts;
   }

   synchronized boolean limited(String key, int max) {
      long now = System.currentTimeMillis();
      this.windows.entrySet().removeIf((e) -> now - ((Window)e.getValue()).start >= 60000L);
      Window w = (Window)this.windows.getOrDefault(key, new Window(now, 0));
      if (w.count < max && this.windows.size() <= 10000) {
         this.windows.put(key, new Window(w.start, w.count + 1));
         return false;
      } else {
         return true;
      }
   }

   static ResponseStatusException fail(int status, String msg) {
      return new ResponseStatusException(HttpStatus.valueOf(status), msg);
   }

   static String actor(HttpServletRequest r) {
      if (Boolean.TRUE.equals(r.getAttribute("ingestion"))) {
         return "ingestor";
      } else {
         HttpSession s = r.getSession(false);
         return s == null ? null : (String)s.getAttribute("actor");
      }
   }

   static String role(HttpServletRequest r) {
      if (Boolean.TRUE.equals(r.getAttribute("ingestion"))) {
         return "ingestor";
      } else {
         HttpSession s = r.getSession(false);
         return s == null ? null : (String)s.getAttribute("role");
      }
   }

   static boolean isAdmin(HttpServletRequest r) {
      return "admin".equals(role(r));
   }

   static void admin(HttpServletRequest r) {
      if (!isAdmin(r)) {
         throw fail(403, "Administrator access required");
      }
   }

   static void reauthenticated(HttpServletRequest r) {
      HttpSession session = r.getSession(false);
      Object time = session == null ? null : session.getAttribute("reauthAt");
      if (time instanceof Long last) {
         if (System.currentTimeMillis() - last <= 300000L) {
            return;
         }
      }

      throw fail(403, "Confirm your identity before performing this action.");
   }

   protected void doFilterInternal(HttpServletRequest r, HttpServletResponse p, FilterChain chain) throws IOException, ServletException {
      p.setHeader("X-Content-Type-Options", "nosniff");
      p.setHeader("Referrer-Policy", "same-origin");
      p.setHeader("X-Frame-Options", "DENY");
      p.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
      p.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'");
      if (!this.policy.demo()) {
         p.setHeader("Strict-Transport-Security", "max-age=31536000");
      }

      String path = r.getServletPath();
      if (path.isEmpty()) path = r.getRequestURI();
      if (path.startsWith("/api/")) {
         p.setHeader("Cache-Control", "no-store");
         String auth = r.getHeader("Authorization");
         boolean ingestion = path.equals("/api/transactions") && r.getMethod().equals("POST") && auth != null && auth.startsWith("Bearer ") && this.policy.validIngestionKey(auth.substring(7));
         if (ingestion) {
            r.setAttribute("ingestion", true);
         }

         if (!r.getMethod().equals("GET") && !ingestion && !"console".equals(r.getHeader("X-FraudGuard"))) {
            p.sendError(403);
            return;
         }

         if (!Set.of("/api/login", "/api/ready", "/api/live").contains(path) && actor(r) == null) {
            // Session discovery exposes no account data and never creates a session.
            if (path.equals("/api/session") && r.getMethod().equals("GET")) {
               p.setStatus(HttpServletResponse.SC_NO_CONTENT);
               return;
            }
            p.sendError(401);
            return;
         }

         if (r.getMethod().equals("POST")) {
            boolean authAttempt = path.equals("/api/login") || path.equals("/api/reauth");
            String key = authAttempt ? "login:" + r.getRemoteAddr() : "write:" + actor(r);
            if (this.limited(key, authAttempt ? 15 : 120)) {
               if (authAttempt) {
                  this.alerts.report("Authentication rate limit reached");
               }

               p.sendError(429);
               return;
            }
         }
      }

      String actorRole = role(r);

      try {
         chain.doFilter(r, p);
      } finally {
         if ("admin".equals(actorRole) && r.getMethod().equals("POST") && p.getStatus() == 403) {
            this.alerts.report("An administrator action was denied by a security control");
         }

      }

   }

   static record Window(long start, int count) {
   }
}
