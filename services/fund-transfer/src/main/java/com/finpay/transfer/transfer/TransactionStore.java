package com.finpay.transfer.transfer;

import org.springframework.stereotype.Component;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@Component
public class TransactionStore {

    private final Deque<TransferReceipt> recent = new ArrayDeque<>();
    private final Map<String, TransferReceipt> byId = new LinkedHashMap<>();

    public TransactionStore() {
        reset();
    }

    public synchronized int reset() {
        byId.clear();
        recent.clear();
        List<TransferReceipt> seeds = seed();
        seeds.forEach(this::save);
        return seeds.size();
    }

    public synchronized void save(TransferReceipt receipt) {
        byId.put(receipt.getTransactionId(), receipt);
        recent.removeIf(item -> item.getTransactionId().equals(receipt.getTransactionId()));
        recent.addFirst(receipt);
        while (recent.size() > 200) {
            TransferReceipt dropped = recent.removeLast();
            if (recent.stream().noneMatch(item -> item.getTransactionId().equals(dropped.getTransactionId()))) {
                byId.remove(dropped.getTransactionId());
            }
        }
    }

    public synchronized Optional<TransferReceipt> find(String id) {
        return Optional.ofNullable(byId.get(id));
    }

    public synchronized List<TransferReceipt> recentFor(String accountNumber) {
        return recent.stream()
                .filter(item -> accountNumber.equals(item.getSourceAccount()))
                .limit(50)
                .toList();
    }

    private List<TransferReceipt> seed() {
        List<TransferReceipt> seeds = new ArrayList<>();
        seeds.add(posted(
                "FT-SEED-RT-001",
                "REALTIME",
                500_000L,
                6_500L,
                "008",
                "1122334455",
                "BUDI SANTOSO",
                "Invoice 1842",
                26 * 60,
                240L
        ));
        seeds.add(posted(
                "FT-SEED-BF-002",
                "BI_FAST",
                150_000L,
                2_500L,
                "002",
                "9876543210",
                "SITI RAHMA",
                "Dinner split",
                2 * 60,
                180L
        ));
        seeds.add(TransferReceipt.builder()
                .transactionId("FT-SEED-FAIL-003")
                .status("RJCT")
                .error("BI_FAST_TIMEOUT")
                .message("BI-Fast upstream did not respond before the timeout.")
                .suggestion("Sistem BI-Fast tujuan sedang lambat. Coba gunakan Real-time Online.")
                .retryable(true)
                .channel("BI_FAST")
                .amount(250_000L)
                .fee(2_500L)
                .totalDebit(0L)
                .currency("IDR")
                .sourceAccount("1234567890")
                .sourceBankCode("014")
                .destinationAccount("5566778899")
                .destinationBankCode("009")
                .destinationName("DEWI LESTARI")
                .note("School fee")
                .reference("FT-SEED-FAIL-003")
                .messageType("pacs.008.001.08")
                .steps(List.of(
                        "Validated payment order",
                        "Beneficiary account resolved",
                        "BI-Fast clearing timed out before settlement",
                        "Source ledger was not debited"
                ))
                .processingTimeMs(5_040L)
                .createdAt(Instant.now().minus(20, ChronoUnit.MINUTES).toString())
                .build());
        return seeds;
    }

    private TransferReceipt posted(
            String id,
            String channel,
            long amount,
            long fee,
            String destinationBankCode,
            String destinationAccount,
            String destinationName,
            String note,
            long minutesAgo,
            long processingTimeMs
    ) {
        return TransferReceipt.builder()
                .transactionId(id)
                .status("ACSC")
                .retryable(false)
                .channel(channel)
                .amount(amount)
                .fee(fee)
                .totalDebit(amount + fee)
                .currency("IDR")
                .sourceAccount("1234567890")
                .sourceBankCode("014")
                .destinationAccount(destinationAccount)
                .destinationBankCode(destinationBankCode)
                .destinationName(destinationName)
                .note(note)
                .reference(id)
                .messageType("pacs.008.001.08")
                .steps(List.of("Settled in the sandbox ledger"))
                .processingTimeMs(processingTimeMs)
                .createdAt(Instant.now().minus(minutesAgo, ChronoUnit.MINUTES).toString())
                .build();
    }
}
