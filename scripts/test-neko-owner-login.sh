#!/usr/bin/env bash

syncspace_test_owner_login() {
  local name password payload registration_code login_response token

  if ! command -v jq >/dev/null || ! command -v openssl >/dev/null; then
    printf 'This test needs jq and openssl.\n' >&2
    return 1
  fi

  if [ -n "${SYNCSPACE_TEST_OWNER_NAME:-}" ] && [ -n "${SYNCSPACE_TEST_OWNER_PASSWORD:-}" ]; then
    name="$SYNCSPACE_TEST_OWNER_NAME"
    password="$SYNCSPACE_TEST_OWNER_PASSWORD"
    registration_code=skipped
  else
    name="neko_owner_$(date +%s)_$RANDOM"
    password="$(openssl rand -hex 16)" || return 1
    payload="$(jq -n --arg username "$name" --arg email "$name@example.com" --arg password "$password" '{username: $username, email: $email, password: $password}')" || return 1

    registration_code="$(curl --insecure --silent --show-error --output /dev/null --write-out '%{http_code}' \
      --request POST https://localhost:8443/api/auth/register \
      --header 'Content-Type: application/json' --data "$payload")" || return 1
    if [ "$registration_code" != 201 ]; then
      printf 'Registration failed: HTTP %s\n' "$registration_code" >&2
      return 1
    fi
  fi

  payload="$(jq -n --arg identifier "$name" --arg password "$password" '{identifier: $identifier, password: $password}')" || return 1
  login_response="$(curl --insecure --silent --show-error --fail-with-body \
    --request POST https://localhost:8443/api/auth/login \
    --header 'Content-Type: application/json' --data "$payload")" || return 1
  token="$(jq -er '.accessToken | select(type == "string" and length > 0)' <<< "$login_response")" || return 1

  OWNER_NAME="$name"
  OWNER_TOKEN="$token"
  SYNCSPACE_TEST_OWNER_NAME="$name"
  SYNCSPACE_TEST_OWNER_PASSWORD="$password"
  export OWNER_NAME OWNER_TOKEN
  if [ "$registration_code" = skipped ]; then
    printf 'Existing test owner logged in again.\n'
  else
    printf 'Registration: HTTP %s\n' "$registration_code"
  fi
  printf 'Owner token saved: yes\n'
}

syncspace_test_owner_login
