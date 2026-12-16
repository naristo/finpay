package com.finpay.transfer.transfer;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finpay.transfer.chaos.ChaosService;
import com.finpay.transfer.chaos.SimulatedFault;
import com.finpay.transfer.ledger.LedgerPosting;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

@Slf4j
@Service
public class TransferService {

    static final Map<String, String> BANKS = Map.of(
            "014", "BCA",
            "002", "BRI",
            "008", "Mandiri",
            "009", "BNI",
            "022", "CIMB Niaga",
            "013", "Permata",
            "011", "Danamon",
            "200", "BTN"
    );

    private static final long MIN_AMOUNT = 10_000L;
    private static final long BI_FAST_FEE = 2_500L;
    private static final long REALTIME_FEE = 6_500L;
    private static final long BI_FAST_MAX = 250_000_000L;
    private static final long REALTIME_MAX = 1_000_000_000L;
    private static final Pattern ACCOUNT = Pattern.compile("\\d{10}");
    private static final Pattern TX_ID = Pattern.compile("[A-Za-z0-9._:-]{8,40}");
    private static final Pattern PROXY = Pattern.compile("[A-Za-z0-9+_.@\\-]{3,64}");
    private static final Set<String> CHANNELS = Set.of("BI_FAST", "REALTIME");

    private final RestClient balanceClient;
    private final RestClient accountClient;
    private final TransactionStore store;
    private final ChaosService chaosService;
    private final ObjectMapper objectMapper;

    public TransferService(
            @Qualifier("balanceClient") RestClient balanceClient,
            @Qualifier("accountClient") RestClient accountClient,
            TransactionStore store,
            ChaosService chaosService,
            ObjectMapper objectMapper
    ) {
        this.balanceClient = balanceClient;
        this.accountClient = accountClient;
        this.store = store;
        this.chaosService = chaosService;
        this.objectMapper = objectMapper;
    }

    public Outcome submit(TransferRequest request, String channel, boolean loadTest) {
        long started = System.nanoTime();
        String rejection = validate(request, channel);
        if (rejection != null) {
            return plainError(400, "INVALID_TRANSFER", false, rejection,
                    "Check the bank, 10-digit account, and amount, then submit again.", started);
        }

        Draft draft = draft(request, channel);
        Optional<TransferReceipt> existing = store.find(draft.transactionId());
        if (existing.isPresent()) {
            TransferReceipt prior = existing.get();
            return plainError(422, "DUPLICATE_TRANSACTION_ID", false,
                    "Transaction id " + draft.transactionId() + " already exists with status " + prior.getStatus() + ".",
                    "Start a new payment instead of replaying this transaction id.", started);
        }

        chaosService.delay();
        SimulatedFault fault = chaosService.pickFault();
        if (fault != null) {
            List<String> steps = List.of(
                    "Chaos policy intercepted the payment before ledger posting",
                    "Source account was not debited"
            );
            TransferReceipt receipt = rejected(draft, fault.error(), fault.status(), fault.retryable(),
                    fault.message(), fault.suggestion(), steps, started);
            if (!loadTest) {
                store.save(receipt);
            }
            log.info("chaos reject {} {} {}", draft.transactionId(), channel, fault.error());
            return new Outcome(fault.status(), receipt);
        }

        if (loadTest) {
            TransferReceipt receipt = accepted(draft, "LOAD TEST", feeFor(channel), List.of(
                    "Load-test header accepted",
                    "Ledger posting skipped so the demo balance stays intact"
            ), started);
            return new Outcome(200, receipt);
        }

        List<String> steps = new ArrayList<>();
        steps.add("Validated payment order");

        JsonNode inquiry;
        try {
            inquiry = post(accountClient, "/api/v1/account/inquire", Map.of(
                    "bankCode", draft.destinationBankCode(),
                    "accountNumber", draft.destinationAccount()
            ));
        } catch (UpstreamException ex) {
            steps.add("Beneficiary inquiry failed");
            steps.add("Source account was not debited");
            return persistedUpstream(draft, ex, steps, started);
        }
        String destinationName = text(inquiry, "accountName", "UNKNOWN");
        steps.add("Resolved beneficiary " + destinationName);

        long fee = feeFor(channel);
        String channelLabel = "BI_FAST".equals(channel) ? "BI-Fast" : "Real-time";
        try {
            post(balanceClient, "/api/v1/balance/mutate", LedgerPosting.builder()
                    .accountNumber(draft.sourceAccount())
                    .amount(draft.amount())
                    .fee(fee)
                    .direction("DEBIT")
                    .description(channelLabel + " transfer to " + destinationName)
                    .channel(channel)
                    .reference(draft.transactionId() + "-DR")
                    .counterparty(destinationName + " · " + draft.destinationAccount())
                    .build());
        } catch (UpstreamException ex) {
            steps.add("Source debit rejected");
            steps.add("No funds were posted");
            return persistedUpstream(draft, ex, steps, started);
        }
        steps.add("Debited source ledger");

        try {
            post(balanceClient, "/api/v1/balance/mutate", LedgerPosting.builder()
                    .accountNumber(draft.destinationAccount())
                    .amount(draft.amount())
                    .fee(0)
                    .direction("CREDIT")
                    .description(channelLabel + " transfer from sandbox wallet")
                    .channel(channel)
                    .reference(draft.transactionId() + "-CR")
                    .counterparty(draft.sourceAccount())
                    .build());
        } catch (UpstreamException ex) {
            steps.add("Beneficiary credit failed");
            boolean reversed = reverse(draft, fee, destinationName);
            steps.add(reversed
                    ? "Source debit reversed"
                    : "Reversal failed. Reset the sandbox ledger from the lab panel.");
            return persistedUpstream(draft, ex, steps, started);
        }
        steps.add("Credited beneficiary ledger");
        steps.add("BI_FAST".equals(channel)
                ? "BI-Fast pacs.008 accepted for settlement (ACSC)"
                : "Real-time online switch acknowledged the credit");

        TransferReceipt receipt = accepted(draft, destinationName, fee, steps, started);
        store.save(receipt);
        log.info("settled {} {} {}", draft.transactionId(), channel, draft.amount());
        return new Outcome(200, receipt);
    }

    private boolean reverse(Draft draft, long fee, String destinationName) {
        try {
            post(balanceClient, "/api/v1/balance/mutate", LedgerPosting.builder()
                    .accountNumber(draft.sourceAccount())
                    .amount(draft.amount() + fee)
                    .fee(0)
                    .direction("CREDIT")
                    .description("Reversal of " + draft.transactionId())
                    .channel(draft.channel())
                    .reference(draft.transactionId() + "-REV")
                    .counterparty(destinationName)
                    .build());
            return true;
        } catch (UpstreamException ex) {
            log.warn("Reversal failed for {}: {}", draft.transactionId(), ex.getMessage());
            return false;
        }
    }

    private Outcome persistedUpstream(Draft draft, UpstreamException ex, List<String> steps, long started) {
        int status = ex.status == 0 ? 502 : ex.status;
        String code = text(ex.body, "error", status >= 500 ? "UPSTREAM_UNAVAILABLE" : "UPSTREAM_REJECTED");
        String message = text(ex.body, "message", "A downstream sandbox service rejected the payment.");
        String suggestion = text(ex.body, "suggestion", "Retry shortly. If a fault is armed in the lab panel, clear it first.");
        boolean retryable = ex.body != null && ex.body.path("retryable").asBoolean(status >= 500);
        TransferReceipt receipt = rejected(draft, code, status, retryable, message, suggestion, steps, started);
        store.save(receipt);
        return new Outcome(status, receipt);
    }

    private JsonNode post(RestClient client, String path, Object body) {
        try {
            return client.post()
                    .uri(path)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(body)
                    .retrieve()
                    .body(JsonNode.class);
        } catch (RestClientResponseException ex) {
            JsonNode node = null;
            try {
                node = objectMapper.readTree(ex.getResponseBodyAsString());
            } catch (Exception ignored) {
                node = null;
            }
            throw new UpstreamException(ex.getStatusCode().value(), node, ex.getMessage());
        } catch (RestClientException ex) {
            throw new UpstreamException(502, null, ex.getMessage());
        }
    }

    private TransferReceipt accepted(Draft draft, String destinationName, long fee, List<String> steps, long started) {
        TransferReceipt receipt = base(draft, destinationName, "ACSC", null, null, null, false, fee, draft.amount() + fee, steps, started);
        receipt.setIso20022(iso(receipt));
        return receipt;
    }

    private TransferReceipt rejected(
            Draft draft,
            String code,
            int status,
            boolean retryable,
            String message,
            String suggestion,
            List<String> steps,
            long started
    ) {
        TransferReceipt receipt = base(draft, null, "RJCT", code, message, suggestion, retryable, feeFor(draft.channel()), 0L, steps, started);
        receipt.setIso20022(iso(receipt));
        receipt.setMessage(message);
        return receipt;
    }

    private TransferReceipt base(
            Draft draft,
            String destinationName,
            String status,
            String error,
            String message,
            String suggestion,
            boolean retryable,
            long fee,
            long totalDebit,
            List<String> steps,
            long started
    ) {
        return TransferReceipt.builder()
                .transactionId(draft.transactionId())
                .status(status)
                .error(error)
                .message(message)
                .suggestion(suggestion)
                .retryable(retryable)
                .channel(draft.channel())
                .amount(draft.amount())
                .fee(fee)
                .totalDebit(totalDebit)
                .currency("IDR")
                .sourceAccount(draft.sourceAccount())
                .sourceBankCode(draft.sourceBankCode())
                .destinationAccount(draft.destinationAccount())
                .destinationBankCode(draft.destinationBankCode())
                .destinationName(destinationName)
                .note(draft.note())
                .proxyId(draft.proxyId())
                .reference(draft.transactionId())
                .messageType("pacs.008.001.08")
                .steps(steps)
                .processingTimeMs(elapsed(started))
                .createdAt(Instant.now().toString())
                .build();
    }

    private Map<String, Object> iso(TransferReceipt receipt) {
        Map<String, Object> header = new LinkedHashMap<>();
        header.put("msgId", receipt.getReference());
        header.put("creDtTm", receipt.getCreatedAt());
        header.put("nbOfTxs", 1);
        header.put("sttlmMtd", "CLRG");

        Map<String, Object> paymentId = new LinkedHashMap<>();
        paymentId.put("endToEndId", receipt.getReference());
        paymentId.put("txId", receipt.getTransactionId());

        Map<String, Object> credit = new LinkedHashMap<>();
        credit.put("pmtId", paymentId);
        credit.put("pmtTpInf", Map.of("lclInstrm", "BI_FAST".equals(receipt.getChannel()) ? "INST" : "RTOL"));
        credit.put("intrBkSttlmAmt", Map.of("ccy", "IDR", "value", receipt.getAmount()));
        credit.put("chrgBr", "DEBT");
        credit.put("dbtr", Map.of(
                "nm", "DEMO USER",
                "acct", receipt.getSourceAccount(),
                "bankCode", receipt.getSourceBankCode()
        ));
        credit.put("cdtr", Map.of(
                "nm", receipt.getDestinationName() == null ? "" : receipt.getDestinationName(),
                "acct", receipt.getDestinationAccount(),
                "bankCode", receipt.getDestinationBankCode()
        ));
        if (receipt.getProxyId() != null) {
            credit.put("cdtrProxyId", receipt.getProxyId());
        }
        credit.put("rmtInf", Map.of("ustrd", receipt.getNote() == null ? "" : receipt.getNote()));
        credit.put("purp", Map.of("cd", "OTHR"));

        Map<String, Object> document = new LinkedHashMap<>();
        document.put("messageType", receipt.getMessageType());
        document.put("grpHdr", header);
        document.put("cdtTrfTxInf", credit);
        document.put("txSts", receipt.getStatus());
        if (receipt.getError() != null) {
            document.put("stsRsn", receipt.getError());
        }
        return document;
    }

    private Outcome plainError(int status, String code, boolean retryable, String message, String suggestion, long started) {
        TransferReceipt receipt = TransferReceipt.builder()
                .status("RJCT")
                .error(code)
                .message(message)
                .suggestion(suggestion)
                .retryable(retryable)
                .processingTimeMs(elapsed(started))
                .createdAt(Instant.now().toString())
                .build();
        return new Outcome(status, receipt);
    }

    private Draft draft(TransferRequest request, String channel) {
        String supplied = request.transactionId() == null ? "" : request.transactionId().trim();
        String transactionId = supplied.isBlank()
                ? "FT-" + UUID.randomUUID().toString().replace("-", "").substring(0, 20)
                : supplied;
        String note = request.note() == null ? null : request.note().trim();
        if (note != null && note.isEmpty()) {
            note = null;
        }
        String proxy = request.proxyId() == null ? null : request.proxyId().trim();
        if (proxy != null && proxy.isEmpty()) {
            proxy = null;
        }
        return new Draft(
                transactionId,
                request.sourceAccount().trim(),
                request.sourceBankCode().trim(),
                request.destinationAccount().trim(),
                request.destinationBankCode().trim(),
                request.amount(),
                note,
                proxy,
                channel
        );
    }

    private String validate(TransferRequest request, String channel) {
        if (request == null) {
            return "Payment body is required.";
        }
        if (!CHANNELS.contains(channel)) {
            return "Channel must be BI_FAST or REALTIME.";
        }
        if (request.sourceAccount() == null || !ACCOUNT.matcher(request.sourceAccount().trim()).matches()) {
            return "Source account must be 10 digits.";
        }
        if (request.destinationAccount() == null || !ACCOUNT.matcher(request.destinationAccount().trim()).matches()) {
            return "Destination account must be 10 digits.";
        }
        if (request.sourceBankCode() == null || !BANKS.containsKey(request.sourceBankCode().trim())) {
            return "Source bank code is not in the sandbox directory.";
        }
        if (request.destinationBankCode() == null || !BANKS.containsKey(request.destinationBankCode().trim())) {
            return "Destination bank code is not in the sandbox directory.";
        }
        if (request.amount() == null || request.amount() < MIN_AMOUNT) {
            return "Minimum transfer is Rp 10.000.";
        }
        long max = "BI_FAST".equals(channel) ? BI_FAST_MAX : REALTIME_MAX;
        if (request.amount() > max) {
            return "BI_FAST".equals(channel)
                    ? "BI-Fast sandbox limit is Rp 250.000.000 per payment."
                    : "Real-time sandbox limit is Rp 1.000.000.000 per payment.";
        }
        if (request.currency() != null && !request.currency().isBlank() && !"IDR".equalsIgnoreCase(request.currency().trim())) {
            return "Only IDR is enabled in this sandbox.";
        }
        if (request.sourceAccount().trim().equals(request.destinationAccount().trim())
                && request.sourceBankCode().trim().equals(request.destinationBankCode().trim())) {
            return "Source and destination account are the same.";
        }
        if (request.transactionId() != null && !request.transactionId().isBlank()
                && !TX_ID.matcher(request.transactionId().trim()).matches()) {
            return "Transaction id must be 8-40 characters: letters, numbers, dot, underscore, colon, or hyphen.";
        }
        if (request.note() != null && request.note().trim().length() > 140) {
            return "Note must be 140 characters or fewer.";
        }
        if (request.proxyId() != null && !request.proxyId().isBlank()) {
            if (!"BI_FAST".equals(channel)) {
                return "Proxy id is only used for BI-Fast.";
            }
            if (!PROXY.matcher(request.proxyId().trim()).matches()) {
                return "Proxy id must look like a phone number or email, 3-64 characters.";
            }
        }
        return null;
    }

    private static long feeFor(String channel) {
        return "BI_FAST".equals(channel) ? BI_FAST_FEE : REALTIME_FEE;
    }

    private static long elapsed(long started) {
        return Math.max(0, (System.nanoTime() - started) / 1_000_000);
    }

    private static String text(JsonNode node, String field, String fallback) {
        if (node == null || node.path(field).isMissingNode() || node.path(field).isNull()) {
            return fallback;
        }
        String value = node.path(field).asText();
        return value == null || value.isBlank() ? fallback : value;
    }

    private record Draft(
            String transactionId,
            String sourceAccount,
            String sourceBankCode,
            String destinationAccount,
            String destinationBankCode,
            long amount,
            String note,
            String proxyId,
            String channel
    ) {
    }

    private static final class UpstreamException extends RuntimeException {
        private final int status;
        private final JsonNode body;

        private UpstreamException(int status, JsonNode body, String message) {
            super(message);
            this.status = status;
            this.body = body;
        }
    }
}
