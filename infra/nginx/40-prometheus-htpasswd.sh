#!/bin/sh
# Run by the nginx image's entrypoint (/docker-entrypoint.d) before nginx
# starts. Prometheus has no login of its own, so the gateway asks for one on
# port 9090 (auth_basic in default.conf.template). This writes the user and a
# SHA-512 crypt hash of PROMETHEUS_PASSWORD to the file nginx checks.
# No password set: the file stays empty and every request gets 401, so
# Prometheus is never left open by mistake. The password is never printed.
set -eu

file=/etc/nginx/prometheus.htpasswd
umask 077

if [ -z "${PROMETHEUS_PASSWORD:-}" ]; then
    : > "$file"
    echo "$0: PROMETHEUS_PASSWORD is empty; https://localhost:9090 will refuse every login" >&2
    exit 0
fi

# Through stdin, so the password never appears in the process list.
hash="$(printf '%s' "$PROMETHEUS_PASSWORD" | openssl passwd -6 -stdin)"
printf '%s:%s\n' "${PROMETHEUS_USER:-admin}" "$hash" > "$file"
echo "$0: Prometheus login ready for user ${PROMETHEUS_USER:-admin}"
