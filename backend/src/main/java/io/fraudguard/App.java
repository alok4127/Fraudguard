package io.fraudguard;

import java.io.Console;
import java.nio.file.Path;
import java.util.Arrays;
import org.h2.store.fs.FilePath;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

@SpringBootApplication
@Controller
public class App {
   public static void main(String[] args) throws Exception {
      if (args.length == 2 && args[0].equals("--check-storage")) {
         FilePath path = FilePath.get(args[1]);
         if (path.exists() && !path.canWrite()) {
            System.err.println("H2 cannot verify database write access in this location. Check the Java process permissions and use a writable local ledger directory.");
            System.exit(2);
         }

      } else if (args.length == 3 && args[0].equals("--restore-backup")) {
         EncryptedBackups.restore(Path.of(args[1]), Path.of(args[2]), SecurityPolicy.decodeKey((String)System.getenv().getOrDefault("FG_BACKUP_KEY", ""), "FG_BACKUP_KEY"));
         System.out.println("Backup authenticated and restored to the new destination.");
      } else if (args.length == 1 && args[0].equals("--hash-password")) {
         Console console = System.console();
         if (console == null) {
            throw new IllegalStateException("Run this command in a terminal");
         } else {
            char[] password = console.readPassword("Password (at least 12 characters): ", new Object[0]);

            try {
               if (password == null || password.length < 12) {
                  throw new IllegalArgumentException("Password too short");
               }

               System.out.println(CredentialCrypto.hash(new String(password)));
            } finally {
               if (password != null) {
                  Arrays.fill(password, '\u0000');
               }

            }

         }
      } else {
         SpringApplication.run(App.class, args);
      }
   }

   @GetMapping({"/", "/overview", "/transactions", "/transactions/{id}", "/cases", "/cases/{id}", "/rules", "/risk-monitor", "/analytics", "/settings", "/simulator", "/system-health"})
   public String console() {
      return "forward:/index.html";
   }
}
