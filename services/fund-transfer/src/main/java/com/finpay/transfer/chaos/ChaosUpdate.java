package com.finpay.transfer.chaos;

import lombok.Data;

@Data
public class ChaosUpdate {
    private int latencyMs;
    private String forceError;
    private double randomFailureRate;
}
