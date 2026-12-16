package com.finpay.transfer.transfer;

import com.fasterxml.jackson.annotation.JsonInclude;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;
import java.util.Map;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonInclude(JsonInclude.Include.NON_NULL)
public class TransferReceipt {
    private String transactionId;
    private String status;
    private String error;
    private String message;
    private String suggestion;
    private Boolean retryable;
    private String channel;
    private Long amount;
    private Long fee;
    private Long totalDebit;
    private String currency;
    private String sourceAccount;
    private String sourceBankCode;
    private String destinationAccount;
    private String destinationBankCode;
    private String destinationName;
    private String note;
    private String proxyId;
    private String reference;
    private String messageType;
    private Map<String, Object> iso20022;
    private List<String> steps;
    private Long processingTimeMs;
    private String createdAt;
}
