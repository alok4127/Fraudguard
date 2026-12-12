package io.fraudguard;

import java.util.concurrent.atomic.AtomicLong;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@EnableScheduling
class LiveDemo {
    private final Ledger ledger;
    private final boolean enabled;
    private final AtomicLong lastViewer = new AtomicLong();
    private int sequence;

    LiveDemo(Ledger ledger, @Value("${FG_LIVE_DEMO:true}") boolean enabled) {
        this.ledger = ledger;
        this.enabled = enabled;
    }

    void observe() {
        lastViewer.set(System.currentTimeMillis());
    }

    boolean enabled() {
        return enabled;
    }

    @Scheduled(fixedDelay = 10000)
    void generate() {
        long now = System.currentTimeMillis();
        if (!enabled || now - lastViewer.get() > 35000) return;
        int step = Math.floorMod(sequence++, 3 * (Ledger.scenarios.size() - 1));
        String scenario = step % 3 == 0 ? Ledger.scenarios.get(1 + step / 3) : "normal";
        ledger.simulate(scenario, "live-simulator", now);
    }
}
