package io.fraudguard;

import java.util.concurrent.atomic.AtomicLong;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@EnableScheduling
class LiveDemo {
   private final Ledger ledger;
   private final boolean enabled;
   private final AtomicLong lastViewer = new AtomicLong();
   private int sequence;

   LiveDemo(Ledger ledger, @Value("${FG_LIVE_DEMO:true}") boolean enabled) {
      this.ledger = ledger;
      this.enabled = enabled;
   }

   void observe() {
      this.lastViewer.set(System.currentTimeMillis());
   }

   boolean enabled() {
      return this.enabled;
   }

   @Scheduled(
      fixedDelay = 10000L
   )
   void generate() {
      long now = System.currentTimeMillis();
      if (this.enabled && now - this.lastViewer.get() <= 35000L) {
         int step = Math.floorMod(this.sequence++, 3 * (Ledger.scenarios.size() - 1));
         String scenario = step % 3 == 0 ? (String)Ledger.scenarios.get(1 + step / 3) : "normal";
         this.ledger.simulate(scenario, "live-simulator", now);
      }
   }
}
