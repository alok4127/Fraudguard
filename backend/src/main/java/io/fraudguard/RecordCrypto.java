package io.fraudguard;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
class RecordCrypto {
   private static final SecureRandom RANDOM = new SecureRandom();
   private final byte[] key;

   RecordCrypto(SecurityPolicy policy, @Value("${FG_RECORD_KEY:}") String configured) {
      if (configured.isBlank() && policy.demo()) {
         try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(policy.auditKey(), "HmacSHA256"));
            this.key = mac.doFinal("FraudGuard demo event encryption v1".getBytes(StandardCharsets.UTF_8));
         } catch (GeneralSecurityException error) {
            throw new IllegalStateException(error);
         }
      } else {
         this.key = SecurityPolicy.decodeKey(configured, "FG_RECORD_KEY");
         if (MessageDigest.isEqual(this.key, policy.auditKey())) {
            throw new IllegalStateException("FG_RECORD_KEY must differ from the audit key");
         }
      }

   }

   boolean usesKey(byte[] candidate) {
      return MessageDigest.isEqual(this.key, candidate);
   }

   private static byte[] context(String tx, String kind, String actor, long at) {
      return String.join("|", Objects.toString(tx, ""), kind, actor, Long.toString(at)).getBytes(StandardCharsets.UTF_8);
   }

   String seal(String value, String tx, String kind, String actor, long at) {
      try {
         byte[] nonce = new byte[12];
         RANDOM.nextBytes(nonce);
         Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
         cipher.init(1, new SecretKeySpec(this.key, "AES"), new GCMParameterSpec(128, nonce));
         cipher.updateAAD(context(tx, kind, actor, at));
         byte[] ciphertext = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
         byte[] packed = Arrays.copyOf(nonce, nonce.length + ciphertext.length);
         System.arraycopy(ciphertext, 0, packed, nonce.length, ciphertext.length);
         return "v1:" + Base64.getEncoder().encodeToString(packed);
      } catch (GeneralSecurityException error) {
         throw new IllegalStateException("Cannot protect event note", error);
      }
   }

   String open(String sealed, String tx, String kind, String actor, long at) {
      try {
         if (!sealed.startsWith("v1:")) {
            throw new IllegalArgumentException();
         } else {
            byte[] packed = Base64.getDecoder().decode(sealed.substring(3));
            if (packed.length < 28) {
               throw new IllegalArgumentException();
            } else {
               Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
               cipher.init(2, new SecretKeySpec(this.key, "AES"), new GCMParameterSpec(128, packed, 0, 12));
               cipher.updateAAD(context(tx, kind, actor, at));
               return new String(cipher.doFinal(packed, 12, packed.length - 12), StandardCharsets.UTF_8);
            }
         }
      } catch (IllegalArgumentException | GeneralSecurityException error) {
         throw new IllegalStateException("Event note cannot be authenticated; check the record key and database integrity", error);
      }
   }

   List<Map<String,Object>> reveal(List<Map<String,Object>> rows) {
      return rows.stream().map((row) -> {
         Map<String, Object> copy = new LinkedHashMap(row);
         Object cipher = copy.remove("note_cipher");
         if (cipher instanceof String sealed) {
            copy.put("note", this.open(sealed, (String)row.get("tx"), (String)row.get("kind"), (String)row.get("actor"), ((Number)row.get("at_ms")).longValue()));
         }

         return copy;
      }).toList();
   }
}
