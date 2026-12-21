package io.fraudguard;

import java.math.BigDecimal;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

class SessionAndScoringTest {
    @Test void sessionDiscoveryDoesNotExposeAccountOrCreateSession() throws Exception {
        var policy = new SecurityPolicy("demo","127.0.0.1","jdbc:h2:mem:test",false,false,false,false,"","");
        var access = new Access(policy, null);
        for (String path : new String[]{"/api/session", "/api/me", "/api/transactions"}) {
            var request = new MockHttpServletRequest("GET", path);
            var response = new MockHttpServletResponse();
            access.doFilter(request, response, (req, res) -> fail("Anonymous request reached protected controller"));
            assertEquals(path.equals("/api/session") ? 204 : 401, response.getStatus());
            assertEquals("no-store", response.getHeader("Cache-Control"));
            assertNull(request.getSession(false));
            assertEquals(0, response.getContentAsByteArray().length);
        }
    }

    @Test void expiredConfirmationAndSessionRequireAuthentication() throws Exception {
        var request = new MockHttpServletRequest("GET", "/api/stream");
        var session = request.getSession();
        session.setAttribute("actor", "admin");
        session.setAttribute("role", "admin");
        session.setAttribute("reauthAt", System.currentTimeMillis() - 301000L);
        assertEquals(403, assertThrows(ResponseStatusException.class,
            () -> Access.reauthenticated(request)).getStatusCode().value());
        session.invalidate();
        var response = new MockHttpServletResponse();
        var policy = new SecurityPolicy("demo","127.0.0.1","jdbc:h2:mem:test",false,false,false,false,"","");
        new Access(policy, null).doFilter(
            request, response, (req, res) -> fail("Invalid session reached stream"));
        assertEquals(401, response.getStatus());
    }

    @Test void inclusiveAmountAndVelocityContributionsAreCappedOnlyAfterSumming() {
        var context = new Risk.Context(4, new BigDecimal("3.000"), 1, false, false, false);
        for (int weight : new int[]{44,45,46,65,66}) {
            assertEquals(Math.min(100, weight+35),
                Risk.score(context, Map.of("VELOCITY",weight,"AMOUNT",35)));
        }
        assertEquals(35, Risk.score(new Risk.Context(0, BigDecimal.ONE, 2, false,false,false), Risk.baseline));
    }
}
