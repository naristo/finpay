package com.finpay.transfer.chaos;

public record SimulatedFault(
        String error,
        int status,
        boolean retryable,
        String message,
        String suggestion
) {
    public static SimulatedFault from(String code) {
        return switch (code) {
            case "INSUFFICIENT_FUNDS" -> new SimulatedFault(
                    code,
                    422,
                    false,
                    "Simulated insufficient funds on the source account.",
                    "Lower the amount, or reset the sandbox ledger from the lab panel, then retry.");
            case "BANK_SYSTEM_OFFLINE" -> new SimulatedFault(
                    code,
                    500,
                    true,
                    "Destination bank core is offline.",
                    "The destination bank is offline. Wait a moment, or send the payment to another bank.");
            case "BI_FAST_TIMEOUT" -> new SimulatedFault(
                    code,
                    504,
                    true,
                    "BI-Fast upstream did not respond before the timeout.",
                    "Sistem BI-Fast tujuan sedang lambat. Coba gunakan Real-time Online.");
            case "DUPLICATE_TRANSACTION_ID" -> new SimulatedFault(
                    code,
                    422,
                    false,
                    "Simulated duplicate transaction id was rejected by the rail.",
                    "Start a new payment. Replaying the same transaction id will be rejected.");
            default -> new SimulatedFault(
                    "CHAOS_UNKNOWN",
                    500,
                    true,
                    "Unknown chaos fault.",
                    "Clear the lab fault and retry.");
        };
    }
}
