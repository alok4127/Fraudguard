package io.fraudguard;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class LocalDemoTest {
    private SecurityPolicy policy(String mode, String host, String url, boolean shortcut) {
        return new SecurityPolicy(mode, host, url, true, shortcut, false, false,
            "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", "x".repeat(40));
    }
    @Test void requiresEmbeddedLocalDemo() {
        assertTrue(policy("demo","127.0.0.1","jdbc:h2:file:./demo",true).localDemoLogin());
        assertThrows(IllegalStateException.class, () -> policy("demo","0.0.0.0","jdbc:h2:file:./demo",true));
        assertThrows(IllegalStateException.class, () -> policy("demo","127.0.0.1","jdbc:postgresql://localhost/test",true));
        assertThrows(IllegalStateException.class, () -> policy("production","127.0.0.1","jdbc:postgresql://localhost/test",true));
        assertTrue(policy("production","127.0.0.1","jdbc:postgresql://localhost/test",false).mfa());
    }
}
