package com.finpay.transfer.transfer;

public record TransferRequest(
        String transactionId,
        String sourceAccount,
        String sourceBankCode,
        String destinationAccount,
        String destinationBankCode,
        Long amount,
        String currency,
        String note,
        String proxyId
) {
}

record Outcome(int httpStatus, TransferReceipt receipt) {
}
