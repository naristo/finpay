package com.finpay.transfer.transfer;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping("/api/v1/transfer")
public class TransferController {

    private final TransferService transferService;
    private final TransactionStore store;

    public TransferController(TransferService transferService, TransactionStore store) {
        this.transferService = transferService;
        this.store = store;
    }

    @PostMapping("/bi-fast")
    public ResponseEntity<TransferReceipt> biFast(
            @RequestBody TransferRequest request,
            @RequestHeader(value = "X-Simulation-Mode", required = false) String simulationMode
    ) {
        return respond(transferService.submit(request, "BI_FAST", loadTest(simulationMode)));
    }

    @PostMapping("/realtime")
    public ResponseEntity<TransferReceipt> realtime(
            @RequestBody TransferRequest request,
            @RequestHeader(value = "X-Simulation-Mode", required = false) String simulationMode
    ) {
        return respond(transferService.submit(request, "REALTIME", loadTest(simulationMode)));
    }

    @GetMapping("/recent")
    public Map<String, Object> recent(@RequestParam String accountNumber) {
        return Map.of(
                "accountNumber", accountNumber,
                "transfers", store.recentFor(accountNumber)
        );
    }

    @GetMapping("/{transactionId}")
    public ResponseEntity<?> one(@PathVariable String transactionId) {
        return store.find(transactionId)
                .<ResponseEntity<?>>map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.status(404).body(Map.of(
                        "error", "NOT_FOUND",
                        "message", "Unknown transaction id.",
                        "status", 404,
                        "retryable", false
                )));
    }

    private ResponseEntity<TransferReceipt> respond(Outcome outcome) {
        return ResponseEntity.status(outcome.httpStatus()).body(outcome.receipt());
    }

    private boolean loadTest(String simulationMode) {
        return "load-test".equalsIgnoreCase(simulationMode);
    }
}
