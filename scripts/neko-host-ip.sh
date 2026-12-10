#!/usr/bin/env bash
# Print the address browsers use to reach Neko's WebRTC media port.
# Usage: bash scripts/neko-host-ip.sh [env-file]
#
# A value set in the env file wins. When it is empty (the default), use this
# machine's LAN address: browsers ignore 127.0.0.1 as a media address
# (Firefox by default), so the video would stay black. Falls back to
# 127.0.0.1 when no network is up.
set -uo pipefail

env_file="${1:-.env}"

if [[ -r "$env_file" ]]; then
    configured="$(sed -n 's/^NEKO_WEBRTC_NAT1TO1=//p' "$env_file" | tail -n 1 | tr -d "\"' \r")"
    if [[ -n "$configured" ]]; then
        printf '%s\n' "$configured"
        exit 0
    fi
fi

# The source address of the default route is the LAN address.
ip="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -n 1)"
[[ -n "$ip" ]] || ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
printf '%s\n' "${ip:-127.0.0.1}"
