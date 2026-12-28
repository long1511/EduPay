#!/usr/bin/env bash
# End to end through nginx: register → (promote to instructor) → create + publish course →
# student buys → SePay webhook → course appears in "my courses".
set -euo pipefail
BASE=${BASE:-http://localhost:8080}
J='Content-Type: application/json'
fail() { echo "::error::$1"; exit 1; }
field() { python3 -c "import sys,json; print(json.load(sys.stdin)$1)"; }

curl -fsS "$BASE/" | grep -q '<div id="root">' || fail "frontend not served"
[ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/me/courses")" = 401 ] || fail "API open without token"

TEACHER=$(curl -fsS -H "$J" -d '{"email":"teacher@smoke.dev","name":"Giảng viên","password":"password123"}' "$BASE/api/auth/register" | field '["token"]')
docker compose exec -T mongo mongosh --quiet edupay --eval 'db.users.updateOne({email:"teacher@smoke.dev"},{$set:{role:"instructor"}})' >/dev/null
COURSE=$(curl -fsS -H "$J" -H "Authorization: Bearer $TEACHER" -d '{"title":"Khoá smoke test","price":199000}' "$BASE/api/courses" | field '["_id"]')
curl -fsS -X PATCH -H "$J" -H "Authorization: Bearer $TEACHER" -d '{"published":true}' "$BASE/api/courses/$COURSE" >/dev/null

STUDENT=$(curl -fsS -H "$J" -d '{"email":"student@smoke.dev","name":"Học viên","password":"password123"}' "$BASE/api/auth/register" | field '["token"]')
CODE=$(curl -fsS -H "$J" -H "Authorization: Bearer $STUDENT" -d "{\"courseId\":\"$COURSE\"}" "$BASE/api/orders" | field '["code"]')

[ "$(curl -s -o /dev/null -w '%{http_code}' -H "$J" -H 'Authorization: Apikey wrong' -d '{}' "$BASE/api/payments/sepay/webhook")" = 401 ] || fail "webhook accepted a bad key"
RESULT=$(curl -fsS -H "$J" -H "Authorization: Apikey $SEPAY_API_KEY" \
  -d "{\"id\":9001,\"content\":\"CK $CODE\",\"transferType\":\"in\",\"transferAmount\":199000,\"referenceCode\":\"FT1\"}" \
  "$BASE/api/payments/sepay/webhook" | field '["result"]')
[ "$RESULT" = paid ] || fail "webhook result $RESULT"

OWNED=$(curl -fsS -H "Authorization: Bearer $STUDENT" "$BASE/api/me/courses" | field '[0]["course"]["title"]')
[ "$OWNED" = "Khoá smoke test" ] || fail "course not enrolled"
echo "smoke ok: order $CODE paid, student enrolled"
