package io.fraudguard;

import java.nio.ByteBuffer;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Locale;
import javax.crypto.Mac;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;

final class CredentialCrypto {
   static final int ITERATIONS = 600000;

   private CredentialCrypto() {
   }

   static String hash(String password) {
      byte[] salt = new byte[16];
      (new SecureRandom()).nextBytes(salt);
      String var10000 = Base64.getEncoder().encodeToString(salt);
      return "pbkdf2-sha256$600000$" + var10000 + "$" + Base64.getEncoder().encodeToString(derive(password, salt, 600000));
   }

   static boolean validHash(String encoded) {
      try {
         String[] parts = encoded.split("\\$");
         return parts.length == 4 && parts[0].equals("pbkdf2-sha256") && Integer.parseInt(parts[1]) >= 600000 && Integer.parseInt(parts[1]) <= 2000000 && Base64.getDecoder().decode(parts[2]).length >= 16 && Base64.getDecoder().decode(parts[3]).length == 32;
      } catch (RuntimeException var2) {
         return false;
      }
   }

   static boolean matches(String password, String encoded) {
      if (password != null && password.length() <= 1024 && validHash(encoded)) {
         String[] parts = encoded.split("\\$");
         return MessageDigest.isEqual(derive(password, Base64.getDecoder().decode(parts[2]), Integer.parseInt(parts[1])), Base64.getDecoder().decode(parts[3]));
      } else {
         return false;
      }
   }

   private static byte[] derive(String password, byte[] salt, int iterations) {
      PBEKeySpec request = new PBEKeySpec(password.toCharArray(), salt, iterations, 256);

      byte[] var4;
      try {
         var4 = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(request).getEncoded();
      } catch (GeneralSecurityException error) {
         throw new IllegalStateException(error);
      } finally {
         request.clearPassword();
      }

      return var4;
   }

   static String totp(byte[] secret, long step) {
      try {
         Mac mac = Mac.getInstance("HmacSHA1");
         mac.init(new SecretKeySpec(secret, "HmacSHA1"));
         byte[] hash = mac.doFinal(ByteBuffer.allocate(8).putLong(step).array());
         int offset = hash[hash.length - 1] & 15;
         int code = ByteBuffer.wrap(hash, offset, 4).getInt() & Integer.MAX_VALUE;
         return String.format(Locale.ROOT, "%06d", code % 1000000);
      } catch (GeneralSecurityException error) {
         throw new IllegalStateException(error);
      }
   }
}
