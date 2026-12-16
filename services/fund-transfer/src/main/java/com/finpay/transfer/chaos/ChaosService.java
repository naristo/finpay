package com.finpay.transfer.chaos;

import org.springframework.stereotype.Service;

import java.util.List;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.atomic.AtomicReference;

@Service
public class ChaosService {

    public static final List<String> ALLOWED = List.of(
            "INSUFFICIENT_FUNDS",
            "BANK_SYSTEM_OFFLINE",
            "BI_FAST_TIMEOUT",
            "DUPLICATE_TRANSACTION_ID"
    );

    private final AtomicReference<Snapshot> state = new AtomicReference<>(Snapshot.calm());

    public Snapshot get() {
        return state.get();
    }

    public Snapshot update(ChaosUpdate update) {
        if (update == null) {
            throw new IllegalArgumentException("Chaos body is required.");
        }
        int latency = update.getLatencyMs();
        if (latency < 0 || latency > 15_000) {
            throw new IllegalArgumentException("latencyMs must be between 0 and 15000.");
        }
        double rate = update.getRandomFailureRate();
        if (Double.isNaN(rate) || rate < 0 || rate > 1) {
            throw new IllegalArgumentException("randomFailureRate must be between 0 and 1.");
        }
        String force = blankToNull(update.getForceError());
        if (force != null && !ALLOWED.contains(force)) {
            throw new IllegalArgumentException("Unsupported forceError: " + force);
        }
        Snapshot next = new Snapshot(latency, force, rate);
        state.set(next);
        return next;
    }

    public void delay() {
        int latency = state.get().latencyMs();
        if (latency <= 0) {
            return;
        }
        try {
            Thread.sleep(latency);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
        }
    }

    public SimulatedFault pickFault() {
        Snapshot snap = state.get();
        String code = snap.forceError();
        if (code == null && snap.randomFailureRate() > 0
                && ThreadLocalRandom.current().nextDouble() < snap.randomFailureRate()) {
            code = ALLOWED.get(ThreadLocalRandom.current().nextInt(ALLOWED.size()));
        }
        if (code == null) {
            return null;
        }
        return SimulatedFault.from(code);
    }

    private static String blankToNull(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        return value.trim();
    }

    public record Snapshot(int latencyMs, String forceError, double randomFailureRate) {
        static Snapshot calm() {
            return new Snapshot(0, null, 0);
        }
    }
}
