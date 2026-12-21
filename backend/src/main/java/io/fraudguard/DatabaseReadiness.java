package io.fraudguard;

import java.sql.SQLException;
import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionException;
import org.springframework.transaction.support.TransactionTemplate;

@Component
class DatabaseReadiness {
   private static final Logger LOG = LoggerFactory.getLogger(DatabaseReadiness.class);
   private final JdbcTemplate database;
   private final TransactionTemplate write;
   private volatile String lastFailure;

   DatabaseReadiness(JdbcTemplate database, PlatformTransactionManager manager) {
      this.database = database;
      this.write = new TransactionTemplate(manager);
      this.write.setPropagationBehavior(TransactionTemplate.PROPAGATION_REQUIRES_NEW);
      this.write.setTimeout(3);
   }

   boolean writable() {
      try {
         boolean result = Boolean.TRUE.equals(this.write.execute(status -> {
            // Exercise an actual write, but never advance the counter on a health check.
            status.setRollbackOnly();
            return this.database.update("update readiness_probe set writes=writes+1 where id=1") == 1;
         }));
         if (result && this.lastFailure != null) {
            LOG.info("Database write readiness restored");
            this.lastFailure = null;
         }

         return result;
      } catch (TransactionException | DataAccessException unavailable) {
         Throwable cause = unavailable;

         String state;
         for(state = unavailable.getClass().getSimpleName(); cause != null; cause = cause.getCause()) {
            if (cause instanceof SQLException sql) {
               state = Objects.toString(sql.getSQLState(), state);
               break;
            }
         }

         if (!state.equals(this.lastFailure)) {
            this.lastFailure = state;
            LOG.warn("Database write readiness failed ({})", state);
         }

         return false;
      }
   }
}
