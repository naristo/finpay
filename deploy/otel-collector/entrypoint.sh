#!/bin/sh
set -eu

realm=$(printf '%s' "${SPLUNK_REALM:-}" | tr -cd 'a-z0-9')
token=$(printf '%s' "${SPLUNK_ACCESS_TOKEN:-}" | tr -cd 'A-Za-z0-9_-')

if [ -n "$token" ] && [ -n "$realm" ] && [ "$realm" = "${SPLUNK_REALM:-}" ] && [ "$token" = "${SPLUNK_ACCESS_TOKEN:-}" ]; then
  export SPLUNK_REALM="$realm"
  export SPLUNK_ACCESS_TOKEN="$token"
  exec /otelcol-contrib --config /etc/otel/collector-splunk.yaml
fi

echo "Splunk Observability Cloud export is off. Telemetry stays in this collector log."
exec /otelcol-contrib --config /etc/otel/collector-local.yaml
