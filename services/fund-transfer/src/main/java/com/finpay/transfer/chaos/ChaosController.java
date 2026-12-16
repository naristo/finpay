package com.finpay.transfer.chaos;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/debug/chaos")
public class ChaosController {

    private final ChaosService chaosService;

    public ChaosController(ChaosService chaosService) {
        this.chaosService = chaosService;
    }

    @GetMapping
    public Map<String, Object> get() {
        ChaosService.Snapshot snap = chaosService.get();
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("latencyMs", snap.latencyMs());
        body.put("forceError", snap.forceError());
        body.put("randomFailureRate", snap.randomFailureRate());
        body.put("allowedErrors", ChaosService.ALLOWED);
        return body;
    }

    @PutMapping
    public ResponseEntity<?> put(@RequestBody ChaosUpdate update) {
        try {
            chaosService.update(update);
            return ResponseEntity.ok(get());
        } catch (IllegalArgumentException ex) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "INVALID_CHAOS_CONFIG",
                    "message", ex.getMessage(),
                    "status", 400,
                    "retryable", false
            ));
        }
    }
}
