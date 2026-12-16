package com.finpay.transfer.web;

import lombok.extern.slf4j.Slf4j;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.util.Map;

@Slf4j
@RestControllerAdvice
public class ApiErrors {

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<Map<String, Object>> unreadable(HttpMessageNotReadableException ex) {
        log.warn("Unreadable transfer payload: {}", ex.getMessage());
        return ResponseEntity.badRequest().body(Map.of(
                "error", "INVALID_JSON",
                "message", "Request body could not be read as JSON.",
                "status", 400,
                "retryable", false,
                "suggestion", "Send a JSON object with amount, source account, and destination account."
        ));
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Map<String, Object>> unexpected(Exception ex) {
        log.error("Unhandled transfer failure", ex);
        return ResponseEntity.internalServerError().body(Map.of(
                "error", "INTERNAL",
                "message", "Transfer service failed before settlement.",
                "status", 500,
                "retryable", true,
                "suggestion", "Retry the payment. The sandbox ledger was not changed by this failure."
        ));
    }
}
