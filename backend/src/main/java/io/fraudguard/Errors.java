package io.fraudguard;

import java.sql.SQLException;
import java.util.Map;
import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.TransactionException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.server.ResponseStatusException;

@RestControllerAdvice
class Errors {
   private static final Logger LOG = LoggerFactory.getLogger(Errors.class);

   @ExceptionHandler({ResponseStatusException.class})
   ResponseEntity error(ResponseStatusException e) {
      return ResponseEntity.status(e.getStatusCode()).body(Map.of("message", Objects.toString(e.getReason(), "Request failed")));
   }

   @ExceptionHandler({DataAccessException.class, TransactionException.class})
   ResponseEntity database(RuntimeException e) {
      Throwable cause = e;

      String state;
      for(state = ""; cause != null; cause = cause.getCause()) {
         if (cause instanceof SQLException sql) {
            state = Objects.toString(sql.getSQLState(), "");
            break;
         }
      }

      LOG.warn("Database operation failed (SQLState {})", state);
      return ResponseEntity.status(503).body(Map.of("message", "Database operation unavailable. Retry when write readiness is restored; use the same payment idempotency key."));
   }
}
