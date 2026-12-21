package io.fraudguard;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
class DemoSeed implements ApplicationRunner {
   final Ledger ledger;
   final JdbcTemplate db;

   private final boolean enabled;

   DemoSeed(Ledger ledger, JdbcTemplate db, SecurityPolicy policy,
            @org.springframework.beans.factory.annotation.Value("${FG_SEED:true}") boolean seed) {
      this.enabled = policy.demo() && seed;
      this.ledger = ledger;
      this.db = db;
   }

   @Transactional
   public void run(ApplicationArguments args) {
      if (enabled && (Integer)this.db.queryForObject("select count(*) from events", Integer.class) <= 0) {
         this.ledger.lock();
         if ((Integer)this.db.queryForObject("select count(*) from events", Integer.class) <= 0) {
            long now = System.currentTimeMillis();

            for(int i = 0; i < 32; ++i) {
               String scenario = i % 3 == 0 ? (String)Ledger.scenarios.get(1 + i / 3 % (Ledger.scenarios.size() - 1)) : "normal";
               this.ledger.simulate(scenario, "demo-seed", now - (long)(32 - i) * 2400000L);
            }

         }
      }
   }
}
