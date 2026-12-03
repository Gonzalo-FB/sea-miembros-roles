#!/usr/bin/env bash
# End-to-end test: signs in as admin and as member and checks what each may do.
set -uo pipefail
cd "$(dirname "$0")"
[[ -f state.env ]] || { echo "Nothing deployed (no state.env)"; exit 1; }
source state.env
REGION=eu-north-1
pass=0; fail=0
check() { if [[ "$2" == "$3" ]]; then echo "PASS $1"; pass=$((pass+1)); else echo "FAIL $1 (got $2, want $3)"; fail=$((fail+1)); fi; }

token() {
  local email pw
  read -r _ email pw < <(grep "^$1 " test-users.txt)
  curl -s "https://cognito-idp.$REGION.amazonaws.com/" \
    -H "Content-Type: application/x-amz-json-1.1" \
    -H "X-Amz-Target: AWSCognitoIdentityProviderService.InitiateAuth" \
    -d "{\"AuthFlow\":\"USER_PASSWORD_AUTH\",\"ClientId\":\"$CLIENT_ID\",\"AuthParameters\":{\"USERNAME\":\"$email\",\"PASSWORD\":\"$pw\"}}" \
    | jq -r .AuthenticationResult.IdToken
}
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

ADMIN=$(token admin); MEMBER=$(token member)
check "admin can sign in"  "$([[ ${#ADMIN} -gt 100 ]] && echo yes)" yes
check "member can sign in" "$([[ ${#MEMBER} -gt 100 ]] && echo yes)" yes

check "no login is refused" "$(code "$API_URL/members")" 401
check "admin /me says admin" "$(curl -s -H "Authorization: Bearer $ADMIN" "$API_URL/me" | jq -r .isAdmin)" true
check "member /me says not admin" "$(curl -s -H "Authorization: Bearer $MEMBER" "$API_URL/me" | jq -r .isAdmin)" false

NEW=$(curl -s -X POST -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \
  -d '{"name":"Test Person","email":"test@example.com","role":"member"}' "$API_URL/members")
ID=$(echo "$NEW" | jq -r .id)
check "admin can add" "$([[ ${#ID} -eq 36 ]] && echo yes)" yes
check "member can view list" "$(curl -s -H "Authorization: Bearer $MEMBER" "$API_URL/members" | jq --arg id "$ID" '[.[]|select(.id==$id)]|length')" 1
check "admin can edit" "$(curl -s -X PUT -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \
  -d '{"name":"Test Person 2","email":"test@example.com","role":"admin"}' "$API_URL/members/$ID" | jq -r '.name + "/" + .role')" "Test Person 2/admin"
check "member cannot edit" "$(code -X PUT -H "Authorization: Bearer $MEMBER" -H "Content-Type: application/json" -d '{"name":"x"}' "$API_URL/members/$ID")" 403
check "editing unknown member gives 404" "$(code -X PUT -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" -d '{"name":"x"}' "$API_URL/members/nope")" 404
check "bad email is refused" "$(code -X POST -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" -d '{"name":"x","email":"not-an-email"}' "$API_URL/members")" 400
check "missing name is refused" "$(code -X POST -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" -d '{"email":"a@b.co"}' "$API_URL/members")" 400
check "member cannot add" "$(code -X POST -H "Authorization: Bearer $MEMBER" -H "Content-Type: application/json" -d '{"name":"x"}' "$API_URL/members")" 403
check "member cannot remove" "$(code -X DELETE -H "Authorization: Bearer $MEMBER" "$API_URL/members/$ID")" 403
check "admin can remove" "$(code -X DELETE -H "Authorization: Bearer $ADMIN" "$API_URL/members/$ID")" 200
check "browser preflight (CORS) ok" "$(code -X OPTIONS -H 'Origin: https://example.com' -H 'Access-Control-Request-Method: PUT' -H 'Access-Control-Request-Headers: authorization,content-type' "$API_URL/members")" 204

if [[ -n "${APP_ID:-}" ]]; then
  check "website is online" "$(code "https://main.$APP_ID.amplifyapp.com/")" 200
  check "website has config" "$(curl -s "https://main.$APP_ID.amplifyapp.com/config.js" | grep -c "$CLIENT_ID")" 1
fi

echo; echo "$pass passed, $fail failed"
[[ $fail -eq 0 ]]
