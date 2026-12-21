package io.fraudguard;

import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import java.io.IOException;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping({"/api"})
class Sessions {
   private static final Logger LOG = LoggerFactory.getLogger(Sessions.class);
   private final Map<String,Account> users = new HashMap<>();
   private final SecurityPolicy policy;
   private final JdbcTemplate db;
   private final TransactionTemplate transaction;
   private final String dummyHash;

   Sessions(SecurityPolicy policy, ObjectMapper json, JdbcTemplate db, PlatformTransactionManager manager, @Value("${FG_ACCOUNTS_JSON:}") String accounts) throws IOException {
      this.policy = policy;
      this.db = db;
      this.transaction = new TransactionTemplate(manager);
      this.dummyHash = CredentialCrypto.hash(UUID.randomUUID().toString());
      if (policy.demo()) {
         Set<String> passwords = new HashSet();

         for(String role : List.of("admin", "analyst", "reviewer")) {
            if (policy.localDemoLogin() && role.equals("admin")) {
               users.put(role, new Account(role, role, CredentialCrypto.hash("admin"), null));
               continue;
            }
            String password = System.getenv("FG_" + role.toUpperCase(Locale.ROOT) + "_PASSWORD");
            if (password == null || password.length() < 12 || !passwords.add(password)) {
               throw new IllegalStateException("Set distinct demo passwords of at least 12 characters");
            }

            this.users.put(role, new Account(role, role, CredentialCrypto.hash(password), (String)null));
         }

      } else if (accounts.isBlank()) {
         throw new IllegalStateException("Production requires individual FG_ACCOUNTS_JSON accounts");
      } else {
         Set<String> hashes = new HashSet();
         Set<String> otpSecrets = new HashSet();

         for(Account account : json.readValue(accounts, new TypeReference<List<Account>>() {
         })) {
            if (account.username() == null || !account.username().matches("[a-zA-Z0-9_.-]{2,20}") || !Set.of("admin", "analyst", "reviewer").contains(account.role()) || !CredentialCrypto.validHash(account.passwordHash()) || !hashes.add(account.passwordHash()) || account.totpSecret() == null || Base64.getDecoder().decode(account.totpSecret()).length < 20 || !otpSecrets.add(account.totpSecret()) || this.users.putIfAbsent(account.username(), account) != null) {
               throw new IllegalStateException("Invalid or duplicate production account configuration");
            }
         }

         for (String requiredRole : List.of("admin", "analyst", "reviewer")) {
            if (users.values().stream().noneMatch(a -> a.role().equals(requiredRole))) {
               throw new IllegalStateException("Production requires at least one account per role");
            }
         }


      }
   }

   boolean demo() {
      return this.policy.demo();
   }

   boolean localDemoLogin() { return policy.localDemoLogin(); }

   boolean exists(String username) {
      return this.users.containsKey(username);
   }

   @GetMapping({"/users"})
   List users(HttpServletRequest request) {
      Access.admin(request);
      return this.users.keySet().stream().sorted().toList();
   }

   private boolean verifyOtp(Account account, String otp) {
      if (localDemoLogin() && "admin".equals(account.username())) {
         return "admin".equals(otp);
      }
      if (!this.policy.mfa()) {
         return true;
      } else if (otp != null && otp.matches("[0-9]{6}")) {
         long current = System.currentTimeMillis() / 30000L;
         byte[] secret = Base64.getDecoder().decode(account.totpSecret());

         for(long step = current - 1L; step <= current + 1L; ++step) {
            if (CredentialCrypto.totp(secret, step).equals(otp)) {
               long acceptedStep = step;
               return Boolean.TRUE.equals(this.transaction.execute((status) -> {
                  int changed = this.db.update("update mfa_use set last_step=? where username=? and last_step<?", new Object[]{acceptedStep, account.username(), acceptedStep});
                  if (changed == 1) {
                     return true;
                  } else if ((Integer)this.db.queryForObject("select count(*) from mfa_use where username=?", Integer.class, new Object[]{account.username()}) != 0) {
                     return false;
                  } else {
                     try {
                        this.db.update("insert into mfa_use values(?,?)", new Object[]{account.username(), acceptedStep});
                        return true;
                     } catch (DuplicateKeyException var7) {
                        status.setRollbackOnly();
                        return false;
                     }
                  }
               }));
            }
         }

         return false;
      } else {
         return false;
      }
   }

   private Account authenticate(Login login) {
      if (login.username() == null || login.password() == null || login.username().length() > 20) {
         throw Access.fail(401, "Invalid credentials or verification code");
      }
      Account account = (Account)this.users.get(login.username());
      boolean passwordOk = CredentialCrypto.matches(login.password(), account == null ? this.dummyHash : account.passwordHash());
      if (passwordOk && account != null && this.verifyOtp(account, login.otp())) {
         return account;
      } else {
         LOG.warn("Security event: authentication rejected");
         throw Access.fail(401, "Invalid credentials or verification code");
      }
   }

   @PostMapping({"/login"})
   Map login(@RequestBody Login login, HttpServletRequest req) {
      Account account = this.authenticate(login);
      HttpSession old = req.getSession(false);
      if (old != null) {
         old.invalidate();
      }

      HttpSession session = req.getSession(true);
      session.setAttribute("actor", account.username());
      session.setAttribute("role", account.role());
      LOG.info("Security event: successful authentication for {}", account.username());
      return this.me(req);
   }

   @PostMapping({"/reauth"})
   void reauth(@RequestBody Login login, HttpServletRequest req) {
      if (!Objects.equals(login.username(), Access.actor(req))) {
         throw Access.fail(403, "Confirm your own identity");
      } else {
         try {
            this.authenticate(login);
         } catch (ResponseStatusException var4) {
            throw Access.fail(403, "Identity confirmation failed");
         }

         req.getSession().setAttribute("reauthAt", System.currentTimeMillis());
      }
   }

   @GetMapping({"/me", "/session"})
   Map me(HttpServletRequest req) {
      return Map.of("username", Access.actor(req), "role", Access.role(req), "demo", this.policy.demo(), "mfa", this.policy.mfa(), "localDemoLogin", localDemoLogin());
   }

   @PostMapping({"/logout"})
   void logout(HttpServletRequest r) {
      r.getSession().invalidate();
   }

   static record Account(String username, String role, String passwordHash, String totpSecret) {
   }

   static record Login(String username, String password, String otp) {
   }
}
