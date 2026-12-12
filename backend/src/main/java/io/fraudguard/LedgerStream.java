package io.fraudguard;

import jakarta.servlet.http.*;
import java.io.IOException;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
class LedgerStream {
    private final ConcurrentHashMap<SseEmitter,HttpSession> clients = new ConcurrentHashMap<>();
    private final JdbcTemplate database;
    private long sequence = -1, nextHeartbeat;

    LedgerStream(JdbcTemplate database) { this.database = database; }

    @GetMapping(value="/api/stream", produces="text/event-stream")
    SseEmitter subscribe(HttpServletRequest request, HttpServletResponse response) throws IOException {
        if (Access.actor(request)==null) throw Access.fail(401,"Sign in first");
        response.setHeader("X-Accel-Buffering","no");
        var client = new SseEmitter(600000L);
        Runnable remove = () -> clients.remove(client);
        client.onCompletion(remove);
        client.onError(error -> remove.run());
        client.onTimeout(remove);
        client.send(SseEmitter.event().name("connected").data("ready"));
        clients.put(client,request.getSession(false));
        return client;
    }

    // Closing the tab cancels an outstanding asynchronous response on Windows.
    @ExceptionHandler(IOException.class)
    void disconnected(IOException error, HttpServletResponse response) throws IOException {
        if (!response.isCommitted()) throw error;
    }

    // One shared committed-event check. No account details go over this channel.
    @Scheduled(fixedDelay=1000)
    void notifyViewers() {
        if (clients.isEmpty()) return;
        long latest=database.queryForObject("select coalesce(max(seq),0) from events",Long.class);
        long now=System.currentTimeMillis();
        boolean changed=latest!=sequence;
        if (!changed && now<nextHeartbeat) return;
        nextHeartbeat=now+12000;
        sequence=latest;
        clients.forEach((client,session)->{
            try {
                if (session.getAttribute("actor")==null) {
                    clients.remove(client);
                    client.complete();
                    return;
                }
                client.send(SseEmitter.event().name(changed?"ledger":"heartbeat").data("sync"));
            } catch (IOException | IllegalStateException closed) {
                clients.remove(client);
            }
        });
    }
}