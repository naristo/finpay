package com.finpay.transfer.transfer;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

@Component
public class TransactionStore {

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;

    public TransactionStore(JdbcTemplate jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        ensureSchema();
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM transfers", Integer.class);
        if (count == null || count == 0) {
            seed().forEach(this::save);
        }
    }

    public synchronized int reset() {
        jdbc.update("DELETE FROM transfers");
        List<TransferReceipt> seeds = seed();
        seeds.forEach(this::save);
        return seeds.size();
    }

    public synchronized void save(TransferReceipt receipt) {
        String createdAt = receipt.getCreatedAt() == null || receipt.getCreatedAt().isBlank()
                ? Instant.now().toString()
                : receipt.getCreatedAt();
        jdbc.update(
                """
                INSERT INTO transfers (transaction_id, source_account, created_at, receipt)
                VALUES (?, ?, ?::timestamptz, ?::jsonb)
                ON CONFLICT (transaction_id) DO UPDATE
                SET source_account = EXCLUDED.source_account,
                    created_at = EXCLUDED.created_at,
                    receipt = EXCLUDED.receipt
                """,
                receipt.getTransactionId(),
                receipt.getSourceAccount() == null ? "" : receipt.getSourceAccount(),
                createdAt,
                write(receipt)
        );
        jdbc.update(
                """
                DELETE FROM transfers
                WHERE transaction_id IN (
                    SELECT transaction_id FROM transfers
                    ORDER BY created_at DESC
                    OFFSET 200
                )
                """
        );
    }

    public synchronized Optional<TransferReceipt> find(String id) {
        List<TransferReceipt> found = jdbc.query(
                "SELECT receipt::text FROM transfers WHERE transaction_id = ?",
                (rs, row) -> read(rs.getString(1)),
                id
        );
        return found.stream().findFirst();
    }

    public synchronized List<TransferReceipt> recentFor(String accountNumber) {
        return jdbc.query(
                """
                SELECT receipt::text FROM transfers
                WHERE source_account = ?
                ORDER BY created_at DESC
                LIMIT 50
                """,
                (rs, row) -> read(rs.getString(1)),
                accountNumber
        );
    }

    private void ensureSchema() {
        jdbc.execute(
                """
                CREATE TABLE IF NOT EXISTS transfers (
                    transaction_id TEXT PRIMARY KEY,
                    source_account TEXT NOT NULL,
                    created_at TIMESTAMPTZ NOT NULL,
                    receipt JSONB NOT NULL
                )
                """
        );
        jdbc.execute(
                """
                CREATE INDEX IF NOT EXISTS transfers_source_created_idx
                ON transfers (source_account, created_at DESC)
                """
        );
    }

    private String write(TransferReceipt receipt) {
        try {
            return mapper.writeValueAsString(receipt);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("transfer receipt could not be stored");
        }
    }

    private TransferReceipt read(String json) {
        try {
            return mapper.readValue(json, TransferReceipt.class);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("transfer receipt could not be read");
        }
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
