#!/bin/sh
set -eu

realm=$(printf '%s' "${SPLUNK_REALM:-}" | tr -cd 'a-z0-9')
token=$(printf '%s' "${SPLUNK_RUM_ACCESS_TOKEN:-}" | tr -cd 'A-Za-z0-9_-')
if [ "$realm" != "${SPLUNK_REALM:-}" ] || [ "$token" != "${SPLUNK_RUM_ACCESS_TOKEN:-}" ]; then
  realm=""
  token=""
fi

cat > /usr/share/nginx/html/rum-config.js << EOF
window.FINPAY_RUM = { realm: "${realm}", token: "${token}" };
EOF

if [ "$#" -eq 0 ]; then
  set -- nginx -g "daemon off;"
fi
exec "$@"
