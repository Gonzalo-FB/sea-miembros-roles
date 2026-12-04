#!/usr/bin/env bash
# End-to-end test against the deployed app: signs in with each role and checks what each may do.
# Needs DEMO_MODE=1 deploy (the default) for the "give access" checks.
set -uo pipefail
cd "$(dirname "$0")"
[[ -f state.env ]] || { echo "Nothing deployed (no state.env)"; exit 1; }
source state.env
REGION=eu-north-1
pass=0; fail=0
check() { if [[ "$2" == "$3" ]]; then echo "PASS $1"; pass=$((pass+1)); else echo "FAIL $1 (got '$2', want '$3')"; fail=$((fail+1)); fi; }
idp() { curl -s "https://cognito-idp.$REGION.amazonaws.com/" -H "Content-Type: application/x-amz-json-1.1" -H "X-Amz-Target: AWSCognitoIdentityProviderService.$1" -d "$2"; }
login() { idp InitiateAuth "{\"AuthFlow\":\"USER_PASSWORD_AUTH\",\"ClientId\":\"$CLIENT_ID\",\"AuthParameters\":{\"USERNAME\":\"$1\",\"PASSWORD\":\"$2\"}}"; }
token_for() { local e p; read -r _ e p < <(grep "^$1 " test-users.txt); login "$e" "$p" | jq -r .AuthenticationResult.IdToken; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
call() { local t=$1 m=$2 path=$3; shift 3; curl -s -X "$m" -H "Authorization: Bearer $t" -H "Content-Type: application/json" "$@" "$API_URL$path"; }
callc() { local t=$1 m=$2 path=$3; shift 3; code -X "$m" -H "Authorization: Bearer $t" -H "Content-Type: application/json" "$@" "$API_URL$path"; }
long() { [[ ${#1} -gt 100 ]] && echo yes || echo no; }

START=$(date -u +%Y-%m-%dT%H:%M:%S)
echo "-- signing in"
SEA=$(token_for sea-admin); CLUB=$(token_for club-admin); MEM=$(token_for member); UPM=$(token_for upm-admin); MOD=$(token_for moderator)
check "sea-admin can sign in" "$(long "$SEA")" yes
check "club-admin UC3M can sign in" "$(long "$CLUB")" yes
check "member UC3M can sign in" "$(long "$MEM")" yes
check "club-admin UPM can sign in" "$(long "$UPM")" yes
check "moderator UC3M can sign in" "$(long "$MOD")" yes

echo "-- who am I"
check "no token is refused" "$(code "$API_URL/members")" 401
check "sea-admin role" "$(call "$SEA" GET /me | jq -r .role)" sea-admin
check "club-admin role + club" "$(call "$CLUB" GET /me | jq -r '.role + "/" + .club')" club-admin/UC3M
check "member role + club" "$(call "$MEM" GET /me | jq -r '.role + "/" + .club')" member/UC3M

echo "-- viewing"
check "member can view the directory" "$([[ $(call "$MEM" GET /members | jq length) -ge 4 ]] && echo yes)" yes
check "member: private emails are hidden" "$(call "$MEM" GET /members | jq '[.[]|select((.showEmail|not) and .email!="" and .email!="member@example.com")]|length')" 0
check "member: phones are never leaked unless shared" "$(call "$MEM" GET /members | jq '[.[]|select((.showPhone|not) and (.phone // "")!="")]|length')" 0
check "member sees their own email" "$(call "$MEM" GET /members | jq -r '.[]|select(.email=="member@example.com")|.email')" member@example.com

echo "-- adding"
U="test.$(date +%s)@example.com"
NEW=$(call "$SEA" POST /members -d "{\"name\":\"Prueba Test\",\"email\":\"$U\",\"club\":\"UPM\",\"position\":\"Eventos\",\"role\":\"member\"}")
ID=$(echo "$NEW" | jq -r .id)
check "sea-admin can add to any club" "$(echo "$NEW" | jq -r .club)" UPM
check "duplicate email refused" "$(callc "$SEA" POST /members -d "{\"name\":\"X\",\"email\":\"$U\",\"club\":\"UPM\"}")" 409
check "bad email refused" "$(callc "$SEA" POST /members -d '{"name":"X","email":"nope","club":"UPM"}')" 400
check "unknown club refused" "$(callc "$SEA" POST /members -d '{"name":"X","email":"x1@example.com","club":"MIT"}')" 400
check "member cannot add" "$(callc "$MEM" POST /members -d '{"name":"X","email":"x2@example.com","club":"UC3M"}')" 403
check "club-admin cannot create a sea-admin" "$(callc "$CLUB" POST /members -d '{"name":"X","email":"x3@example.com","club":"UC3M","role":"sea-admin"}')" 400
C=$(call "$CLUB" POST /members -d "{\"name\":\"Club Test\",\"email\":\"x4.$(date +%s)@example.com\",\"club\":\"UPM\"}")
check "club-admin adds always go to own club" "$(echo "$C" | jq -r .club)" UC3M
CID=$(echo "$C" | jq -r .id)

echo "-- editing"
check "club-admin UC3M cannot edit a UPM member" "$(callc "$CLUB" PUT "/members/$ID" -d "{\"name\":\"Hack\",\"email\":\"$U\",\"club\":\"UPM\"}")" 403
check "club-admin UPM can edit own club member" "$(call "$UPM" PUT "/members/$ID" -d "{\"name\":\"Prueba Editada\",\"email\":\"$U\",\"club\":\"UPM\",\"position\":\"Tesorería\"}" | jq -r '.name + "/" + .position')" "Prueba Editada/Tesorería"
check "member cannot edit" "$(callc "$MEM" PUT "/members/$ID" -d "{\"name\":\"X\",\"email\":\"$U\",\"club\":\"UPM\"}")" 403
check "editing unknown member gives 404" "$(callc "$SEA" PUT /members/nope -d '{"name":"X","email":"x@example.com","club":"UPM"}')" 404
SEA_ID=$(call "$SEA" GET /members | jq -r '.[]|select(.email=="sea-admin@example.com").id')
check "club-admin cannot edit a sea-admin" "$(callc "$CLUB" PUT "/members/$SEA_ID" -d '{"name":"X","email":"sea-admin@example.com","club":"UC3M"}')" 403
check "nobody can change their own role" "$(callc "$SEA" PUT "/members/$SEA_ID" -d '{"name":"Admin SEA","email":"sea-admin@example.com","club":"UC3M","role":"member"}')" 400

echo "-- login access"
check "member cannot give access" "$(callc "$MEM" POST "/members/$ID/access")" 403
check "club-admin UC3M cannot give access to UPM member" "$(callc "$CLUB" POST "/members/$ID/access")" 403
G=$(call "$UPM" POST "/members/$ID/access")
TMP=$(echo "$G" | jq -r .temporaryPassword)
check "club-admin UPM gives access (demo password shown)" "$([[ ${#TMP} -ge 12 ]] && echo yes)" yes
check "giving access twice refused" "$(callc "$UPM" POST "/members/$ID/access")" 409
CH=$(login "$U" "$TMP")
check "first login asks for a new password" "$(echo "$CH" | jq -r .ChallengeName)" NEW_PASSWORD_REQUIRED
NEWPW="Nueva$(openssl rand -hex 4)Pw1"
R=$(idp RespondToAuthChallenge "{\"ChallengeName\":\"NEW_PASSWORD_REQUIRED\",\"ClientId\":\"$CLIENT_ID\",\"Session\":$(echo "$CH" | jq .Session),\"ChallengeResponses\":{\"USERNAME\":$(echo "$CH" | jq .ChallengeParameters.USER_ID_FOR_SRP),\"NEW_PASSWORD\":\"$NEWPW\"}}")
NT=$(echo "$R" | jq -r .AuthenticationResult.IdToken)
check "new user is a UPM member" "$(call "$NT" GET /me | jq -r '.role + "/" + .club')" member/UPM
call "$UPM" PUT "/members/$ID" -d "{\"name\":\"Prueba Editada\",\"email\":\"$U\",\"club\":\"UPM\",\"role\":\"club-admin\"}" >/dev/null
NT2=$(login "$U" "$NEWPW" | jq -r .AuthenticationResult.IdToken)
check "role change reaches the login" "$(call "$NT2" GET /me | jq -r .role)" club-admin
check "cannot change email of someone with access" "$(callc "$SEA" PUT "/members/$ID" -d '{"name":"X","email":"other@example.com","club":"UPM"}')" 400
check "remove access" "$(call "$SEA" DELETE "/members/$ID/access" | jq -r .hasAccess)" false
check "after removing access, login fails" "$(login "$U" "$NEWPW" | jq -r '.__type // "ok"' | sed 's/.*#//')" UserNotFoundException

echo "-- removing"
check "member cannot remove" "$(callc "$MEM" DELETE "/members/$ID")" 403
check "cannot remove yourself" "$(callc "$SEA" DELETE "/members/$SEA_ID")" 400
check "club-admin UPM can remove own club member" "$(callc "$UPM" DELETE "/members/$ID")" 200
check "club-admin removes own test member" "$(callc "$CLUB" DELETE "/members/$CID")" 200

echo "-- join requests (public form + approval)"
pub() { code -X POST -H "Content-Type: application/json" -d "$1" "$API_URL/join-requests"; }
J="join.$(date +%s)@example.com"; J2="join2.$(date +%s)@example.com"
check "public clubs list works without login" "$(curl -s "$API_URL/public/clubs" | jq -r '.clubs|length')" 7
BODY=$(jq -nc --arg e "$J" '{name:"Ana Solicitud",email:$e,club:"UPM",message:"Hola"}')
check "anyone can ask to join (no login)" "$(pub "$BODY")" 201
check "bad join request refused" "$(pub '{"name":"","email":"x","club":"UPM"}')" 400
pub "$(jq -nc --arg e "bot.$(date +%s)@example.com" '{name:"Bot",email:$e,club:"UPM",website:"http://spam"}')" >/dev/null
check "honeypot request is not stored" "$(call "$SEA" GET /join-requests | jq '[.[]|select(.name=="Bot")]|length')" 0
pub "$(jq -nc --arg e "$J2" '{name:"Rechazable",email:$e,club:"UPM"}')" >/dev/null
RID=$(call "$UPM" GET /join-requests | jq -r --arg e "$J" '.[]|select(.email==$e).id')
RID2=$(call "$UPM" GET /join-requests | jq -r --arg e "$J2" '.[]|select(.email==$e).id')
check "UPM admin sees the UPM request" "$([[ -n "$RID" ]] && echo yes)" yes
check "UC3M admin does not see UPM requests" "$(call "$CLUB" GET /join-requests | jq --arg e "$J" '[.[]|select(.email==$e)]|length')" 0
check "member cannot see requests" "$(callc "$MEM" GET /join-requests)" 403
check "UC3M admin cannot approve a UPM request" "$(callc "$CLUB" POST "/join-requests/$RID/approve")" 403
A=$(call "$UPM" POST "/join-requests/$RID/approve" -d '{"giveAccess":true}')
check "UPM admin approves with access" "$(echo "$A" | jq -r '.status + "/" + .member.club + "/" + (.member.hasAccess|tostring)')" approved/UPM/true
check "approved person can log in (first login)" "$(login "$J" "$(echo "$A" | jq -r .member.temporaryPassword)" | jq -r .ChallengeName)" NEW_PASSWORD_REQUIRED
check "approving twice refused" "$(callc "$UPM" POST "/join-requests/$RID/approve")" 404
check "reject a request" "$(call "$SEA" POST "/join-requests/$RID2/reject" | jq -r .status)" rejected
NEWID=$(echo "$A" | jq -r .member.id)

echo "-- moderator"
J3="mod.$(date +%s)@example.com"
pub "$(jq -nc --arg e "$J3" '{name:"Para Moderar",email:$e,club:"UC3M"}')" >/dev/null
check "moderator role + club" "$(call "$MOD" GET /me | jq -r '.role + "/" + .club')" moderator/UC3M
RID3=$(call "$MOD" GET /join-requests | jq -r --arg e "$J3" '.[]|select(.email==$e).id')
check "moderator sees own club's requests" "$([[ -n "$RID3" ]] && echo yes)" yes
check "moderator does not see other clubs' requests" "$(call "$MOD" GET /join-requests | jq '[.[]|select(.club!="UC3M")]|length')" 0
M3=$(call "$MOD" POST "/join-requests/$RID3/approve" -d '{}')
check "moderator approves own club's request" "$(echo "$M3" | jq -r '.status + "/" + .member.role')" approved/member
M3ID=$(echo "$M3" | jq -r .member.id)
check "moderator cannot add members" "$(callc "$MOD" POST /members -d '{"name":"X","email":"m9@example.com","club":"UC3M"}')" 403
check "moderator cannot edit members" "$(callc "$MOD" PUT "/members/$M3ID" -d "{\"name\":\"X\",\"email\":\"$J3\",\"club\":\"UC3M\",\"role\":\"club-admin\"}")" 403
check "moderator cannot remove members" "$(callc "$MOD" DELETE "/members/$M3ID")" 403
check "moderator cannot give access" "$(callc "$MOD" POST "/members/$M3ID/access")" 403
check "moderator cannot import CSV" "$(callc "$MOD" POST /members/import -d '{"csv":"nombre,email,club\nA,a@x.es,UC3M"}')" 403
check "moderator sees only own club's activity" "$(call "$MOD" GET /audit | jq '[.[]|select(.club!="UC3M")]|length')" 0
check "moderator: private emails are hidden" "$(call "$MOD" GET /members | jq '[.[]|select((.showEmail|not) and .email!="" and .email!="moderator@example.com")]|length')" 0
check "club-admin can make someone moderator" "$(call "$CLUB" PUT "/members/$M3ID" -d "{\"name\":\"Para Moderar\",\"email\":\"$J3\",\"club\":\"UC3M\",\"role\":\"moderator\"}" | jq -r .role)" moderator
callc "$CLUB" DELETE "/members/$M3ID" >/dev/null

echo "-- profiles and privacy"
P1='{"bio":"Me gusta el fintech","skills":"Fintech, IA","linkedin":"https://www.linkedin.com/in/demo","phone":"+34 600 111 222","showEmail":true,"showPhone":false}'
check "member edits own profile" "$(call "$MEM" PUT /me/profile -d "$P1" | jq -r '.skills|join(",")')" "Fintech,IA"
check "/me returns the profile" "$(call "$MEM" GET /me | jq -r '.profile.bio')" "Me gusta el fintech"
check "others see the shared email" "$(call "$MOD" GET /members | jq -r '.[]|select(.bio=="Me gusta el fintech")|.email')" member@example.com
check "others don't see the private phone" "$(call "$MOD" GET /members | jq -r '.[]|select(.bio=="Me gusta el fintech")|.phone')" ""
check "admins see the private phone" "$(call "$UPM" GET /members | jq -r '.[]|select(.email=="member@example.com")|.phone')" "+34 600 111 222"
check "bad LinkedIn link refused" "$(callc "$MEM" PUT /me/profile -d '{"linkedin":"https://evil.example/x"}')" 400
MEMID=$(call "$SEA" GET /members | jq -r '.[]|select(.email=="member@example.com").id')
check "club admin edits a profile in own club" "$(call "$CLUB" PUT "/members/$MEMID/profile" -d '{"bio":"Editado por admin","skills":"Eventos"}' | jq -r .bio)" "Editado por admin"
check "UPM admin cannot edit a UC3M profile" "$(callc "$UPM" PUT "/members/$MEMID/profile" -d '{"bio":"x"}')" 403
check "moderator cannot edit someone else's profile" "$(callc "$MOD" PUT "/members/$MEMID/profile" -d '{"bio":"x"}')" 403
check "email hidden again after opting out" "$(call "$MEM" PUT /me/profile -d '{"bio":"","skills":"","showEmail":false}' >/dev/null; call "$MOD" GET /members | jq -r '.[]|select(.name=="Miembro UC3M")|.email')" ""

echo "-- club calendar"
check "member sees only own club and SEA events" "$(call "$MEM" GET /events | jq '[.[]|select(.club!="UC3M" and .club!="SEA")]|length')" 0
check "member cannot add events" "$(callc "$MEM" POST /events -d '{"title":"X","date":"2027-03-01"}')" 403
E1=$(call "$MOD" POST /events -d '{"title":"Test evento mod","date":"2027-03-02","time":"18:00","place":"Aula 1","club":"UPM"}')
check "moderator adds an event, always for own club" "$(echo "$E1" | jq -r .club)" UC3M
E1ID=$(echo "$E1" | jq -r .id)
check "member sees the new club event" "$(call "$MEM" GET /events | jq --arg i "$E1ID" '[.[]|select(.id==$i)]|length')" 1
check "member cannot delete events" "$(callc "$MEM" DELETE "/events/$E1ID")" 403
check "UPM admin cannot delete a UC3M event" "$(callc "$UPM" DELETE "/events/$E1ID")" 403
E2ID=$(call "$SEA" POST /events -d '{"title":"Test evento UPM","date":"2027-03-03","club":"UPM"}' | jq -r .id)
check "SEA admin adds an event for another club" "$([[ ${#E2ID} -eq 36 ]] && echo yes)" yes
check "UC3M member does not see UPM events" "$(call "$MEM" GET /events | jq --arg i "$E2ID" '[.[]|select(.id==$i)]|length')" 0
check "bad date refused" "$(callc "$SEA" POST /events -d '{"title":"X","date":"2027-02-30"}')" 400
check "moderator deletes own club's event" "$(callc "$MOD" DELETE "/events/$E1ID")" 200
check "UPM admin deletes a UPM event" "$(callc "$UPM" DELETE "/events/$E2ID")" 200

echo "-- public website"
check "public events work without login" "$(curl -s "$API_URL/public/events" | jq 'type')" '"array"'
check "public events expose only public fields" "$(curl -s "$API_URL/public/events" | jq '[.[]|keys[]]|unique|map(select(.!="id" and .!="title" and .!="date" and .!="time" and .!="place" and .!="club"))|length')" 0

echo "-- CSV import"
CSV=$'Nombre;Email;Club;Cargo;Rol\n"Ruiz, Ana";csv1.'"$(date +%s)"$'@example.com;UPM;Eventos;Miembro\nSin Email;;UPM;;Miembro\n'
IMP=$(call "$UPM" POST /members/import -d "$(jq -n --arg c "$CSV" '{csv:$c}')")
check "club admin imports CSV (1 added, 1 skipped)" "$(echo "$IMP" | jq -r '"\(.added)/\(.skipped|length)"')" 1/1
check "member cannot import" "$(callc "$MEM" POST /members/import -d '{"csv":"a"}')" 403
CSVID=$(call "$SEA" GET /members | jq -r '.[]|select(.name=="Ruiz, Ana").id')

echo "-- activity log"
check "SEA admin sees the log" "$([[ $(call "$SEA" GET /audit | jq length) -ge 5 ]] && echo yes)" yes
check "log records the approval" "$(call "$SEA" GET /audit | jq --arg e "$J" '[.[]|select(.action=="request.approve" and .targetEmail==$e)]|length')" 1
check "UC3M admin's log has only UC3M entries" "$(call "$CLUB" GET /audit | jq '[.[]|select(.club!="UC3M")]|length')" 0
check "member cannot see the log" "$(callc "$MEM" GET /audit)" 403
callc "$SEA" DELETE "/members/$NEWID" >/dev/null; callc "$SEA" DELETE "/members/$CSVID" >/dev/null

echo "-- browser and website"
check "CORS pre-check ok" "$(code -X OPTIONS -H 'Origin: https://example.com' -H 'Access-Control-Request-Method: PUT' -H 'Access-Control-Request-Headers: authorization,content-type' "$API_URL/members/x")" 204
if [[ -n "${APP_ID:-}" ]]; then
  check "website is online" "$(code "https://main.$APP_ID.amplifyapp.com/")" 200
  check "smart search module served as JavaScript" "$(curl -sI "https://main.$APP_ID.amplifyapp.com/smartsearch.mjs" | grep -ci 'content-type: .*javascript')" 1
  check "calendar links module served as JavaScript" "$(curl -sI "https://main.$APP_ID.amplifyapp.com/calendarlinks.mjs" | grep -ci 'content-type: .*javascript')" 1
  check "website has config" "$(curl -s "https://main.$APP_ID.amplifyapp.com/config.js" | grep -c "$CLIENT_ID")" 1
fi

# Tidy up: remove the activity-log entries and join requests this test run created (not the demo data).
if [[ "${KEEP_TEST_DATA:-}" != 1 ]]; then
  P_="${P:-practice}"
  for pair in "$P_-audit:at" "$P_-requests:createdAt"; do
    t=${pair%%:*}; f=${pair##*:}
    aws dynamodb scan --profile "${AWS_PROFILE:-hackathon}" --region "$REGION" --table-name "$t" \
      --filter-expression "#f >= :s" --expression-attribute-names "{\"#f\":\"$f\"}" \
      --expression-attribute-values "{\":s\":{\"S\":\"$START\"}}" --query 'Items[].id.S' --output text 2>/dev/null | tr '\t' '\n' |
    while read -r id; do [[ -n "$id" ]] && aws dynamodb delete-item --profile "${AWS_PROFILE:-hackathon}" --region "$REGION" \
      --table-name "$t" --key "{\"id\":{\"S\":\"$id\"}}"; done
  done
  echo "(removed this run's test entries from the activity log and requests)"
fi

echo; echo "$pass passed, $fail failed"
[[ $fail -eq 0 ]]
