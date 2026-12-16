package com.finpay.transfer.ledger;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class LedgerPosting {
    private String accountNumber;
    private long amount;
    private long fee;
    private String direction;
    private String description;
    private String channel;
    private String reference;
    private String counterparty;
}
