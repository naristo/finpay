FROM otel/opentelemetry-collector-contrib:0.166.0 AS collector

FROM alpine:3.21
RUN apk add --no-cache ca-certificates \
    && adduser -D -u 10001 otel
COPY --from=collector /otelcol-contrib /otelcol-contrib
COPY collector-local.yaml collector-splunk.yaml /etc/otel/
COPY entrypoint.sh /entrypoint.sh
RUN chmod 755 /otelcol-contrib /entrypoint.sh \
    && chmod 644 /etc/otel/collector-local.yaml /etc/otel/collector-splunk.yaml
USER otel
EXPOSE 4317 4318
ENTRYPOINT ["/entrypoint.sh"]
