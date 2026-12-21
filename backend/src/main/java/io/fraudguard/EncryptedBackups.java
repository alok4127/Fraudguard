package io.fraudguard;

import java.io.ByteArrayInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.ProcessBuilder.Redirect;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.OpenOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
class EncryptedBackups {
   private static final int LIMIT = 268435456;
   private static final byte[] MAGIC;
   private final JdbcTemplate db;
   private final String database;
   private final String user;
   private final String password;
   private final Path directory;
   private final byte[] key;
   private volatile long lastSuccess;
   private volatile String status = "Not scheduled";

   EncryptedBackups(JdbcTemplate db, SecurityPolicy policy, RecordCrypto records, @Value("${spring.datasource.url}") String database, @Value("${spring.datasource.username}") String user, @Value("${spring.datasource.password}") String password, @Value("${FG_BACKUP_DIR:}") String directory, @Value("${FG_BACKUP_KEY:}") String key) {
      this.db = db;
      this.database = database;
      this.user = user;
      this.password = password;
      if (!policy.demo() && directory.isBlank()) {
         throw new IllegalStateException("Production requires encrypted backup configuration");
      } else {
         this.directory = directory.isBlank() ? null : Path.of(directory).toAbsolutePath().normalize();
         this.key = this.directory == null ? null : SecurityPolicy.decodeKey(key, "FG_BACKUP_KEY");
         if (this.key == null || !MessageDigest.isEqual(this.key, policy.auditKey()) && !records.usesKey(this.key)) {
            if (this.directory != null) {
               this.status = "Waiting for backup";
            }

         } else {
            throw new IllegalStateException("FG_BACKUP_KEY must differ from the audit and record keys");
         }
      }
   }

   Map status() {
      return Map.of("status", this.status, "lastSuccess", this.lastSuccess);
   }

   @Scheduled(
      initialDelayString = "${FG_BACKUP_INITIAL_MS:60000}",
      fixedDelayString = "${FG_BACKUP_INTERVAL_MS:3600000}"
   )
   void scheduled() {
      if (this.directory != null) {
         try {
            this.run();
         } catch (RuntimeException var2) {
            LoggerFactory.getLogger(this.getClass()).warn("Encrypted backup failed: {}", this.status);
         }

      }
   }

   synchronized String run() {
      if (this.directory == null) {
         throw Access.fail(409, "Configure an encrypted backup destination");
      } else {
         Path plain = null;
         Path partial = null;
         Process dump = null;
         boolean var29 = false;

         String var51;
         try {
            var29 = true;
            Files.createDirectories(this.directory);
            byte type;
            byte[] data;
            if (this.database.startsWith("jdbc:h2:file:")) {
               type = 1;
               plain = Files.createTempFile(this.directory, ".snapshot-", ".zip");
               this.db.update("BACKUP TO ?", plain.toString());
               if (Files.size(plain) > 268435456L) {
                  throw new IOException("Backup exceeds configured size limit");
               }

               data = Files.readAllBytes(plain);
            } else {
               if (!this.database.startsWith("jdbc:postgresql:")) {
                  throw new IOException("Backups require a persistent database");
               }

               type = 2;
               String uri = this.database.substring(5);
               Path pgDump = Path.of(System.getenv().getOrDefault("FG_PG_DUMP_PATH", "/usr/bin/pg_dump"));
               if (!pgDump.isAbsolute() || !Files.isRegularFile(pgDump) || !Files.isExecutable(pgDump)) {
                  throw new IOException("Set FG_PG_DUMP_PATH to the absolute path of the PostgreSQL dump utility");
               }
               ProcessBuilder builder = new ProcessBuilder(new String[]{pgDump.toString(), "--format=custom", "--no-password", "--username", this.user, "--dbname", uri});
               builder.environment().put("PGPASSWORD", this.password);
               builder.redirectError(Redirect.DISCARD);
               dump = builder.start();
               Process active = dump;
               ScheduledExecutorService deadline = Executors.newSingleThreadScheduledExecutor();

               try {
                  Objects.requireNonNull(active);
                  deadline.schedule(active::destroyForcibly, 120L, TimeUnit.SECONDS);
                  InputStream input = active.getInputStream();

                  try {
                     data = input.readNBytes(268435457);
                     if (data.length > 268435456) {
                        active.destroyForcibly();
                        throw new IOException("Backup exceeds configured size limit");
                     }
                  } catch (Throwable var44) {
                     if (input != null) {
                        try {
                           input.close();
                        } catch (Throwable var41) {
                           var44.addSuppressed(var41);
                        }
                     }

                     throw var44;
                  }

                  if (input != null) {
                     input.close();
                  }

                  if (!active.waitFor(5L, TimeUnit.SECONDS) || active.exitValue() != 0) {
                     throw new IOException("Database snapshot command failed");
                  }
               } finally {
                  deadline.shutdownNow();
               }
            }

            byte[] encrypted = seal(data, type, this.key);
            long var56 = System.currentTimeMillis();
            String filename = "fraudguard-" + var56 + "-" + String.valueOf(UUID.randomUUID()) + ".fgb";
            partial = Files.createTempFile(this.directory, ".encrypted-", ".partial");
            FileOutputStream output = new FileOutputStream(partial.toFile());

            try {
               output.write(encrypted);
               output.getFD().sync();
            } catch (Throwable var43) {
               try {
                  output.close();
               } catch (Throwable var40) {
                  var43.addSuppressed(var40);
               }

               throw var43;
            }

            output.close();
            Files.move(partial, this.directory.resolve(filename), StandardCopyOption.ATOMIC_MOVE);
            this.lastSuccess = System.currentTimeMillis();
            this.status = "Encrypted backup complete";
            var51 = filename;
            var29 = false;
         } catch (Exception var46) {
            this.status = "Backup failed";
            throw Access.fail(503, "Encrypted backup failed. Check database and backup configuration.");
         } finally {
            if (var29) {
               if (dump != null && dump.isAlive()) {
                  dump.destroyForcibly();
               }

               Path[] var15 = new Path[]{plain, partial};
               int var16 = var15.length;
               int var17 = 0;

               while(true) {
                  if (var17 >= var16) {
                     ;
                  } else {
                     Path path = var15[var17];
                     if (path != null) {
                        try {
                           Files.deleteIfExists(path);
                        } catch (IOException var39) {
                        }
                     }

                     ++var17;
                  }
               }
            }
         }

         if (dump != null && dump.isAlive()) {
            dump.destroyForcibly();
         }

         for(Path path : new Path[]{plain, partial}) {
            if (path != null) {
               try {
                  Files.deleteIfExists(path);
               } catch (IOException var42) {
               }
            }
         }

         return var51;
      }
   }

   static byte[] seal(byte[] plain, byte type, byte[] key) throws Exception {
      byte[] nonce = new byte[12];
      (new SecureRandom()).nextBytes(nonce);
      byte[] header = ByteBuffer.allocate(MAGIC.length + 1 + nonce.length).put(MAGIC).put(type).put(nonce).array();
      Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
      cipher.init(1, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
      cipher.updateAAD(header);
      byte[] encrypted = cipher.doFinal(plain);
      return ByteBuffer.allocate(header.length + encrypted.length).put(header).put(encrypted).array();
   }

   static Snapshot unseal(byte[] encrypted, byte[] key) throws Exception {
      int headerLength = MAGIC.length + 13;
      if (encrypted.length >= headerLength + 16 && Arrays.equals(Arrays.copyOf(encrypted, MAGIC.length), MAGIC)) {
         byte type = encrypted[MAGIC.length];
         if (type != 1 && type != 2) {
            throw new IOException("Unknown database format");
         } else {
            byte[] nonce = Arrays.copyOfRange(encrypted, MAGIC.length + 1, headerLength);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(2, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
            cipher.updateAAD(Arrays.copyOf(encrypted, headerLength));
            return new Snapshot(type, cipher.doFinal(encrypted, headerLength, encrypted.length - headerLength));
         }
      } else {
         throw new IOException("Unrecognized backup format");
      }
   }

   static void restore(Path source, Path destination, byte[] key) throws Exception {
      if (Files.size(source) > 268435584L) {
         throw new IOException("Backup exceeds configured size limit");
      } else {
         Snapshot snapshot = unseal(Files.readAllBytes(source), key);
         if (Files.exists(destination, new LinkOption[0])) {
            throw new IOException("Restoration destination must not exist");
         } else if (snapshot.type == 2) {
            Files.write(destination, snapshot.data, new OpenOption[]{StandardOpenOption.CREATE_NEW});
         } else {
            byte[] database = null;
            String file = null;
            ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(snapshot.data));

            try {
               for(ZipEntry entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
                  String name = entry.getName();
                  if (entry.isDirectory() || !name.matches("[a-zA-Z0-9_-]+\\.mv\\.db") || database != null) {
                     throw new IOException("Unexpected H2 snapshot entry");
                  }

                  file = name;
                  database = zip.readNBytes(268435457);
                  if (database.length > 268435456) {
                     throw new IOException("Restored database exceeds limit");
                  }
               }
            } catch (Throwable var10) {
               try {
                  zip.close();
               } catch (Throwable var9) {
                  var10.addSuppressed(var9);
               }

               throw var10;
            }

            zip.close();
            if (database == null) {
               throw new IOException("Snapshot contains no database");
            } else {
               Path base = destination.toAbsolutePath().normalize();
               Path target = base.resolve(file).normalize();
               if (!target.startsWith(base) || !base.equals(target.getParent())) {
                  throw new IOException("Invalid H2 snapshot destination");
               }
               Files.createDirectory(base);
               Files.write(target, database, new OpenOption[]{StandardOpenOption.CREATE_NEW});
            }
         }
      }
   }

   static {
      MAGIC = "FG-BACKUP-1".getBytes(StandardCharsets.US_ASCII);
   }

   static record Snapshot(byte type, byte[] data) {
   }
}
