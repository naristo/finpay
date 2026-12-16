package com.finpay.transfer.web;

import com.finpay.transfer.transfer.TransactionStore;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping("/api/v1/debug")
public class ResetController {

    private final TransactionStore store;

    public ResetController(TransactionStore store) {
        this.store = store;
    }

    @PostMapping("/reset")
    public Map<String, Object> reset() {
        int restored = store.reset();
        return Map.of("reset", true, "restoredTransfers", restored);
    }
}
