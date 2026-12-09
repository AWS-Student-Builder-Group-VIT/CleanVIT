#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:3000}"
ORIGIN="${ORIGIN:-http://localhost:5173}"
STUDENT_EMAIL="${STUDENT_EMAIL:-aarav.2024@vitstudent.ac.in}"
SUP_USER="${SUP_USER:-supA}"
SUP_PASS="${SUP_PASS:-SupDevPass123!}"

COOKIE_STUDENT="$(mktemp)"
COOKIE_SUP="$(mktemp)"
trap 'rm -f "$COOKIE_STUDENT" "$COOKIE_SUP"' EXIT

echo "1. Health check"
curl -sf "$BASE_URL/health" | grep -q '"status":"ok"'

echo "2. Dev login as student ($STUDENT_EMAIL)"
LOGIN_RES=$(curl -sf -c "$COOKIE_STUDENT" -X POST "$BASE_URL/dev/login" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"$STUDENT_EMAIL\"}")
echo "$LOGIN_RES" | grep -q '"role":"STUDENT"'

echo "3. Check /me and /blocks"
curl -sf -b "$COOKIE_STUDENT" "$BASE_URL/me" | grep -q '"role":"STUDENT"'
curl -sf -b "$COOKIE_STUDENT" "$BASE_URL/blocks" | grep -q '"name":"A"'

echo "4. Student creates a cleaning request (or uses existing if seeded)"
REQ_RES=$(curl -s -w "\n%{http_code}" -b "$COOKIE_STUDENT" -X POST "$BASE_URL/requests" \
  -H "Content-Type: application/json" \
  -H "Origin: $ORIGIN" \
  -d '{"note":"Smoke test cleaning request"}')
REQ_CODE=$(echo "$REQ_RES" | tail -n1)
REQ_BODY=$(echo "$REQ_RES" | sed '$d')

if [ "$REQ_CODE" = "201" ]; then
  REQ_ID=$(node -e "console.log(JSON.parse(process.argv[1]).id)" "$REQ_BODY")
elif [ "$REQ_CODE" = "409" ]; then
  REQ_ID=$(node -e "console.log(JSON.parse(process.argv[1]).error.details.existingRequestId)" "$REQ_BODY")
else
  echo "Unexpected status from POST /requests: $REQ_CODE $REQ_BODY"
  exit 1
fi
echo "   Request ID: $REQ_ID"

echo "5. Supervisor logs in ($SUP_USER)"
curl -sf -c "$COOKIE_SUP" -X POST "$BASE_URL/auth/staff/login" \
  -H "Content-Type: application/json" \
  -d "{\"username\":\"$SUP_USER\",\"password\":\"$SUP_PASS\"}" | grep -q '"role":"SUPERVISOR"'

echo "6. Supervisor lists requests and assigns $REQ_ID"
curl -sf -b "$COOKIE_SUP" "$BASE_URL/supervisor/requests" | grep -q "$REQ_ID"
curl -sf -b "$COOKIE_SUP" -X POST "$BASE_URL/supervisor/requests/$REQ_ID/assign" \
  -H "Content-Type: application/json" \
  -H "Origin: $ORIGIN" \
  -d '{"note":"Assigned in smoke test"}' | grep -q '"status":"ASSIGNED"'

echo "7. Student confirms cleaning"
curl -sf -b "$COOKIE_STUDENT" -X POST "$BASE_URL/requests/$REQ_ID/confirm" \
  -H "Content-Type: application/json" \
  -H "Origin: $ORIGIN" \
  -d '{}' | grep -q '"status":"CLEANING_DONE"'

echo "Smoke test passed!"
