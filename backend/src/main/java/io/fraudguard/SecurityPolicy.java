package io.fraudguard;

import jakarta.annotation.PostConstruct;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.postgresql.Driver;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
class SecurityPolicy {
   private final boolean demo;
   private final boolean mfa;
   private final boolean localDemoLogin;
   private final byte[] auditKey;
   private final String ingestionKey;

   SecurityPolicy(@Value("${FG_MODE:demo}") String mode, @Value("${server.address}") String bind, @Value("${spring.datasource.url}") String database, @Value("${server.servlet.session.cookie.secure}") boolean secureCookie, @Value("${FG_LOCAL_DEMO_LOGIN:false}") boolean legacyLogin, @Value("${FG_SEED:true}") boolean seed, @Value("${FG_LIVE_DEMO:true}") boolean live, @Value("${FG_AUDIT_KEY:}") String audit, @Value("${FG_INGESTION_KEY:}") String ingestionKey) {
      if (!mode.equals("demo") && !mode.equals("production")) {
         throw new IllegalStateException("FG_MODE must be demo or production");
      } else {
         this.demo = mode.equals("demo");
         this.mfa = !this.demo;
         this.localDemoLogin = legacyLogin;
         if (legacyLogin && (!this.demo || !database.startsWith("jdbc:h2:file:") || !bind.equals("127.0.0.1"))) {
            throw new IllegalStateException("Local demo sign-in requires loopback and an embedded demo database");
         } else if (this.demo && (!bind.equals("127.0.0.1") || !(database.startsWith("jdbc:h2:file:") || database.startsWith("jdbc:h2:mem:")))) {
            throw new IllegalStateException("Demo mode requires loopback binding and embedded H2");
         } else if (this.demo || database.startsWith("jdbc:postgresql:") && secureCookie && !seed && !live) {
            if (audit.isBlank() && this.demo && database.startsWith("jdbc:h2:mem:")) {
               this.auditKey = new byte[32];
               (new SecureRandom()).nextBytes(this.auditKey);
            } else {
               this.auditKey = decodeKey(audit, "FG_AUDIT_KEY");
            }

            this.ingestionKey = ingestionKey;
            if (!this.demo && ingestionKey.length() < 32) {
               throw new IllegalStateException("Production requires a separate high-entropy FG_INGESTION_KEY");
            }
         } else {
            throw new IllegalStateException("Production requires PostgreSQL, secure cookies and disabled simulation/seed");
         }
      }
   }

   @PostConstruct
   void enforceProductionDriver() {
      if (!this.demo) {
         requirePatchedDriver(Driver.class.getPackage().getImplementationVersion());
      }

   }

   static void requirePatchedDriver(String version) {
      if (version == null) {
         throw new IllegalStateException("Cannot verify PostgreSQL JDBC security version");
      } else {
         Matcher match = Pattern.compile("(\\d+)\\.(\\d+)\\.(\\d+)").matcher(version);
         if (!match.find()) {
            throw new IllegalStateException("Cannot verify PostgreSQL JDBC security version");
         } else {
            int major = Integer.parseInt(match.group(1));
            int minor = Integer.parseInt(match.group(2));
            int patch = Integer.parseInt(match.group(3));
            if (major < 42 || major == 42 && (minor < 7 || minor == 7 && patch < 15)) {
               throw new IllegalStateException("Production requires PostgreSQL JDBC 42.7.15 or newer; rebuild using online dependencies");
            }
         }
      }
   }

   static byte[] decodeKey(String encoded, String setting) {
      try {
         byte[] bytes = Base64.getDecoder().decode(encoded);
         if (bytes.length != 32) {
            throw new IllegalArgumentException();
         } else {
            return bytes;
         }
      } catch (IllegalArgumentException var3) {
         throw new IllegalStateException(setting + " must be a base64-encoded 32-byte key");
      }
   }

   boolean demo() {
      return this.demo;
   }

   boolean localDemoLogin() { return localDemoLogin; }

   boolean mfa() {
      return this.mfa;
   }

   byte[] auditKey() {
      return (byte[])this.auditKey.clone();
   }

   boolean validIngestionKey(String supplied) {
      return !this.ingestionKey.isBlank() && supplied != null && MessageDigest.isEqual(this.ingestionKey.getBytes(StandardCharsets.UTF_8), supplied.getBytes(StandardCharsets.UTF_8));
   }
}
