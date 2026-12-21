package io.fraudguard;

import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
class AuditMonitor {
   private final AuditChain chain;
   private final SecurityAlerts alerts;

   AuditMonitor(AuditChain chain, SecurityAlerts alerts) {
      this.chain = chain;
      this.alerts = alerts;
   }

   @Scheduled(
      initialDelayString = "${FG_AUDIT_CHECK_INITIAL_MS:60000}",
      fixedDelayString = "${FG_AUDIT_CHECK_INTERVAL_MS:300000}"
   )
   void verify() {
      try {
         if (!Boolean.TRUE.equals(this.chain.verify().get("valid"))) {
            this.alerts.report("Audit integrity verification failed");
         }
      } catch (RuntimeException var2) {
         LoggerFactory.getLogger(AuditMonitor.class).warn("Scheduled audit verification unavailable");
      }

   }
}
