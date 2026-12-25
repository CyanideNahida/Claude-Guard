#!/usr/bin/env bash
# Claude Guard · macOS / Linux Fail-Closed Kill-Switch Launcher
#
# Launches Claude Code (or any CLI) only after verifying egress IP / country / org
# via ipinfo.io. While running, a background watchdog polls periodically and
# immediately terminates the target process tree if the proxy drops or IP drifts.
#
# Usage examples:
#   ./tools/claude-guard.sh --check-only
#   ./tools/claude-guard.sh
#   CLAUDE_GUARD_PROXY="http://127.0.0.1:7897" ./tools/claude-guard.sh -- --resume

set -u

PROXY="${CLAUDE_GUARD_PROXY:-${HTTPS_PROXY:-http://127.0.0.1:7897}}"
EXPECTED_COUNTRY="${CLAUDE_GUARD_COUNTRY:-US}"
EXPECTED_IP="${CLAUDE_GUARD_IP:-}"
EXPECTED_ORG="${CLAUDE_GUARD_ORG:-}"
LOCK_INITIAL_IP="${CLAUDE_GUARD_LOCK_IP:-1}"
INTERVAL_SEC="${CLAUDE_GUARD_INTERVAL:-20}"
MAX_FAILS="${CLAUDE_GUARD_MAX_FAILS:-2}"
TIMEOUT_SEC="${CLAUDE_GUARD_TIMEOUT:-8}"
CHECK_URL="${CLAUDE_GUARD_CHECK_URL:-https://ipinfo.io/json}"
TARGET_CMD="${CLAUDE_GUARD_CMD:-claude}"
CHECK_ONLY=0
TARGET_ARGS=()

while [ $# -gt 0 ]; do
  case "$1" in
    --proxy) PROXY="$2"; shift 2 ;;
    --country) EXPECTED_COUNTRY="$2"; shift 2 ;;
    --ip) EXPECTED_IP="$2"; shift 2 ;;
    --org) EXPECTED_ORG="$2"; shift 2 ;;
    --no-lock-ip) LOCK_INITIAL_IP=0; shift ;;
    --interval) INTERVAL_SEC="$2"; shift 2 ;;
    --max-fails) MAX_FAILS="$2"; shift 2 ;;
    --timeout) TIMEOUT_SEC="$2"; shift 2 ;;
    --check-url) CHECK_URL="$2"; shift 2 ;;
    --cmd) TARGET_CMD="$2"; shift 2 ;;
    --check-only) CHECK_ONLY=1; shift ;;
    --) shift; TARGET_ARGS+=("$@"); break ;;
    *) TARGET_ARGS+=("$1"); shift ;;
  esac
done

json_field() {
  # Minimal dependency-free JSON string extractor (works without jq)
  local json="$1"
  local key="$2"
  printf '%s\n' "$json" | sed -n "s/.*\"${key}\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" | head -n 1
}

probe_ip() {
  local curl_args=(-fsS --max-time "$TIMEOUT_SEC")
  if [ -n "$PROXY" ]; then
    curl_args+=(--proxy "$PROXY")
  fi
  curl "${curl_args[@]}" "$CHECK_URL" 2>/dev/null
}

country_allowed() {
  local got="$1"
  local list=",${EXPECTED_COUNTRY},"
  got="$(printf '%s' "$got" | tr '[:lower:]' '[:upper:]')"
  list="$(printf '%s' "$list" | tr '[:lower:]' '[:upper:]' | tr -d ' ')"
  case "$list" in
    *",${got},"*) return 0 ;;
    *) return 1 ;;
  esac
}

validate_json() {
  local json="$1"
  local locked_ip="$2"
  local ip country org
  ip="$(json_field "$json" "ip")"
  country="$(json_field "$json" "country")"
  org="$(json_field "$json" "org")"

  if [ -z "$ip" ]; then
    printf '%s' "Empty or invalid JSON response from IP check endpoint"
    return 1
  fi
  if [ -n "$EXPECTED_COUNTRY" ] && ! country_allowed "$country"; then
    printf '%s' "Country mismatch: got '${country}' (IP: ${ip}), expected [${EXPECTED_COUNTRY}]"
    return 1
  fi
  if [ -n "$EXPECTED_IP" ]; then
    case "$ip" in
      "${EXPECTED_IP}"*) ;;
      *)
        printf '%s' "IP prefix mismatch: got '${ip}', expected prefix '${EXPECTED_IP}'"
        return 1
        ;;
    esac
  fi
  if [ -n "$EXPECTED_ORG" ] && ! printf '%s' "$org" | grep -Eq "$EXPECTED_ORG"; then
    printf '%s' "Org/ASN mismatch: got '${org}', expected pattern '${EXPECTED_ORG}'"
    return 1
  fi
  if [ -n "$locked_ip" ] && [ "$ip" != "$locked_ip" ]; then
    printf '%s' "Egress IP drifted mid-session: was '${locked_ip}', now '${ip}' (${country} / ${org})"
    return 1
  fi
  return 0
}

printf '[Claude-Guard] Pre-flight check via %s (proxy: %s)...\n' "$CHECK_URL" "${PROXY:-system/direct}"

INITIAL_JSON="$(probe_ip)"
if [ $? -ne 0 ] || [ -z "$INITIAL_JSON" ]; then
  printf '[Claude-Guard] BLOCKED: Pre-flight probe failed (proxy unreachable or timed out).\n' >&2
  exit 1
fi

ERR_MSG="$(validate_json "$INITIAL_JSON" "")"
if [ $? -ne 0 ]; then
  printf '[Claude-Guard] BLOCKED: %s\n' "$ERR_MSG" >&2
  exit 1
fi

INIT_IP="$(json_field "$INITIAL_JSON" "ip")"
INIT_COUNTRY="$(json_field "$INITIAL_JSON" "country")"
INIT_ORG="$(json_field "$INITIAL_JSON" "org")"
LOCKED_IP=""
if [ "$LOCK_INITIAL_IP" = "1" ]; then
  LOCKED_IP="$INIT_IP"
fi

printf '[Claude-Guard] PASS: IP=%s | Country=%s | Org=%s\n' "$INIT_IP" "$INIT_COUNTRY" "$INIT_ORG"
if [ -n "$LOCKED_IP" ]; then
  printf '[Claude-Guard] Session IP lock enabled: %s (interval=%ss, maxFails=%s)\n' "$LOCKED_IP" "$INTERVAL_SEC" "$MAX_FAILS"
fi

if [ "$CHECK_ONLY" = "1" ]; then
  exit 0
fi

if ! command -v "$TARGET_CMD" >/dev/null 2>&1; then
  printf '[Claude-Guard] ERROR: Target command "%s" not found on PATH.\n' "$TARGET_CMD" >&2
  exit 127
fi

TRIP_FILE="$(mktemp "${TMPDIR:-/tmp}/claude-guard-trip.XXXXXX")"
rm -f "$TRIP_FILE"

"$TARGET_CMD" "${TARGET_ARGS[@]}" <&0 &
TARGET_PID=$!

watchdog_loop() {
  local target_pid="$1"
  local fails=0
  local reason=""
  local resp=""
  while kill -0 "$target_pid" 2>/dev/null; do
    sleep "$INTERVAL_SEC"
    kill -0 "$target_pid" 2>/dev/null || break

    reason=""
    resp="$(probe_ip)"
    if [ $? -ne 0 ] || [ -z "$resp" ]; then
      reason="Probe error (proxy unreachable or timed out)"
    else
      reason="$(validate_json "$resp" "$LOCKED_IP")"
      [ $? -eq 0 ] && reason=""
    fi

    if [ -n "$reason" ]; then
      fails=$((fails + 1))
      if [ "$fails" -ge "$MAX_FAILS" ]; then
        printf '%s' "$reason" > "$TRIP_FILE"
        if command -v pkill >/dev/null 2>&1; then
          pkill -TERM -P "$target_pid" 2>/dev/null || true
        fi
        kill -TERM "$target_pid" 2>/dev/null || true
        sleep 1
        if command -v pkill >/dev/null 2>&1; then
          pkill -KILL -P "$target_pid" 2>/dev/null || true
        fi
        kill -KILL "$target_pid" 2>/dev/null || true
        break
      fi
    else
      fails=0
    fi
  done
}

watchdog_loop "$TARGET_PID" &
WATCHDOG_PID=$!

cleanup() {
  kill "$WATCHDOG_PID" 2>/dev/null || true
  wait "$WATCHDOG_PID" 2>/dev/null || true
}
trap 'kill -TERM "$TARGET_PID" 2>/dev/null || true; cleanup' INT TERM
trap cleanup EXIT

wait "$TARGET_PID"
TARGET_EXIT=$?

cleanup
trap - EXIT INT TERM

if [ -f "$TRIP_FILE" ]; then
  TRIP_REASON="$(cat "$TRIP_FILE")"
  rm -f "$TRIP_FILE"
  printf '\n==================================================================\n' >&2
  printf '[Claude-Guard] KILL-SWITCH TRIGGERED! Target process terminated.\n' >&2
  printf '[Claude-Guard] Reason: %s\n' "$TRIP_REASON" >&2
  printf '==================================================================\n' >&2
  exit 99
fi

exit "$TARGET_EXIT"
