#!/usr/bin/env bash
# SEA member database: creates everything on AWS (region eu-north-1).
#
#   ./deploy.sh          create everything (about 2 minutes)
#   ./deploy.sh code     upload changed lambda/index.mjs (and CLUBS, DEMO_MODE) again
#   ./deploy.sh web      upload changed web/ folder again
#   ./deploy.sh upgrade  bring an existing deployment up to this code (keeps link, logins, data)
#
# Settings (put them before the command, e.g.  P=sea ./deploy.sh):
#   P=practice                       name prefix for every resource
#   CLUBS="UC3M,UPM,ICADE,UCJC,UCM,UE,CUNEF"   the clubs a member can belong to
#   DEMO_MODE=1                      1 = no emails: "give access" shows a temporary password on screen
#                                    0 = Cognito emails the temporary password (real use)
#   SEED_DEMO=1                      1 = add 12 made-up demo members, 0 = start empty
#   SKIP_HOSTING=1                   no public website, open web/index.html locally instead
#
# Every resource is called "$P-..." and tagged Project=$P. Delete all with ./teardown.sh
set -Eeuo pipefail
cd "$(dirname "$0")"

P="${P:-practice}"
CLUBS="${CLUBS:-UC3M,UPM,ICADE,UCJC,UCM,UE,CUNEF}"
DEMO_MODE="${DEMO_MODE:-1}"; SEED_DEMO="${SEED_DEMO:-1}"
export AWS_PROFILE="${AWS_PROFILE:-hackathon}" AWS_REGION="eu-north-1" AWS_DEFAULT_REGION="eu-north-1" AWS_PAGER=""
MODE="${1:-all}"

TABLE="$P-members"; POOL="$P-members-pool"; CLIENT="$P-web"; ROLE="$P-members-lambda-role"
FN="$P-members-api"; API="$P-members-api"; APP="$P-members-web"; STATE=state.env
REQ_TABLE="$P-requests"; AUDIT_TABLE="$P-audit"; EVENTS_TABLE="$P-events"

lambda_env() { printf '{"Variables":{"TABLE_NAME":"%s","REQUESTS_TABLE":"%s","AUDIT_TABLE":"%s","EVENTS_TABLE":"%s","USER_POOL_ID":"%s","DEMO_MODE":"%s","CLUBS":"%s"}}' "$TABLE" "$REQ_TABLE" "$AUDIT_TABLE" "$EVENTS_TABLE" "$1" "$DEMO_MODE" "$CLUBS"; }
step() { echo; echo "== $(date +%H:%M:%S) $*"; }
die()  { echo; echo "STOPPED: $*" >&2; exit 1; }
save() { echo "$1=\"$2\"" >> "$STATE"; }
# retry N SECONDS command...  (for things AWS needs a moment for, like a brand new IAM role)
retry() { local n=$1 s=$2 i; shift 2; for ((i=1;i<=n;i++)); do "$@" && return 0; echo "  not ready yet, retry $i/$n in ${s}s"; sleep "$s"; done; return 1; }

[[ "$P" =~ ^[a-z][a-z0-9-]{1,20}$ ]] || die "P must be lowercase letters, numbers or -, e.g. P=sea"

# ---------- 1. Who am I? ----------
step "Checking AWS sign-in (profile $AWS_PROFILE, region $AWS_REGION)"
if ! ARN=$(aws sts get-caller-identity --query Arn --output text 2>/dev/null); then
  echo "  Sign-in expired. Opening the AWS sign-in page in your browser..."
  aws login --profile "$AWS_PROFILE" --region "$AWS_REGION" || die "sign-in did not finish"
  ARN=$(aws sts get-caller-identity --query Arn --output text) || die "still not signed in"
fi
[[ "$ARN" == *":root" ]] && die "signed in as ROOT. Use the hackathon role instead."
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
echo "  OK: $ARN"

# ---------- shared pieces (used by a full deploy and by "upgrade") ----------
AUTH_ROUTES=("GET /me" "GET /members" "POST /members" "PUT /members/{id}" "DELETE /members/{id}"
  "POST /members/{id}/access" "DELETE /members/{id}/access" "POST /members/import"
  "GET /join-requests" "POST /join-requests/{id}/approve" "POST /join-requests/{id}/reject" "GET /audit"
  "PUT /me/profile" "PUT /members/{id}/profile" "GET /events" "POST /events" "DELETE /events/{id}"
  "POST /members/{id}/fee")
PUBLIC_ROUTES=("POST /join-requests" "GET /public/clubs" "GET /public/events")   # no login: ask to join, clubs for that form

write_policy() { # $1 = ARN of the members table, $2 = user pool id
  local base="${1%/*}"
  aws iam put-role-policy --role-name "$ROLE" --policy-name "$P-members-access" --policy-document "{
  \"Version\":\"2012-10-17\",\"Statement\":[
   {\"Effect\":\"Allow\",\"Action\":[\"logs:CreateLogGroup\",\"logs:CreateLogStream\",\"logs:PutLogEvents\"],
    \"Resource\":\"arn:aws:logs:$AWS_REGION:$ACCOUNT:log-group:/aws/lambda/$FN:*\"},
   {\"Effect\":\"Allow\",\"Action\":[\"dynamodb:Scan\",\"dynamodb:GetItem\",\"dynamodb:PutItem\",\"dynamodb:DeleteItem\"],
    \"Resource\":[\"$1\",\"$base/$REQ_TABLE\",\"$base/$AUDIT_TABLE\",\"$base/$EVENTS_TABLE\"]},
   {\"Effect\":\"Allow\",\"Action\":[\"cognito-idp:AdminCreateUser\",\"cognito-idp:AdminAddUserToGroup\",\"cognito-idp:AdminRemoveUserFromGroup\",\"cognito-idp:AdminUpdateUserAttributes\",\"cognito-idp:AdminDeleteUser\"],
    \"Resource\":\"arn:aws:cognito-idp:$AWS_REGION:$ACCOUNT:userpool/$2\"}]}"
}

create_routes() { # $1 api id, $2 authorizer id, $3 integration id. Skips routes that already exist.
  local have r
  have=$(aws apigatewayv2 get-routes --api-id "$1" --query 'Items[].RouteKey' --output text | tr '\t' '\n')
  for r in "${AUTH_ROUTES[@]}"; do
    grep -qxF "$r" <<<"$have" || aws apigatewayv2 create-route --api-id "$1" --route-key "$r" \
      --authorization-type JWT --authorizer-id "$2" --target "integrations/$3" >/dev/null
  done
  for r in "${PUBLIC_ROUTES[@]}"; do
    grep -qxF "$r" <<<"$have" || aws apigatewayv2 create-route --api-id "$1" --route-key "$r" --target "integrations/$3" >/dev/null
  done
  return 0
}

update_code() {
  (cd lambda && rm -f ../lambda.zip && zip -q -r ../lambda.zip .)
  aws lambda update-function-code --function-name "$FN" --zip-file fileb://lambda.zip >/dev/null
  aws lambda wait function-updated-v2 --function-name "$FN"
  aws lambda update-function-configuration --function-name "$FN" --environment "$(lambda_env "$POOL_ID")" >/dev/null
  aws lambda wait function-updated-v2 --function-name "$FN"
}

# Cognito groups = roles. Safe to run again: existing groups are left as they are.
ensure_groups() {
  local g
  while read -r g prec desc; do
    aws cognito-idp create-group --user-pool-id "$POOL_ID" --group-name "$g" --precedence "$prec" \
      --description "${desc//_/ }" >/dev/null 2>&1 || true
  done <<'GROUPS'
sea-admin 1 Admin_SEA:_todos_los_clubs
club-admin 2 Admin_de_su_club
moderator 3 Moderador:_revisa_solicitudes_y_actividad_de_su_club
member 4 Miembro:_solo_consulta
GROUPS
}

put_member() { # name email club position role hasAccess
  aws dynamodb put-item --table-name "$TABLE" --item "$(jq -nc --arg id "$(uuidgen | tr A-Z a-z)" --arg n "$1" --arg e "$2" \
    --arg c "$3" --arg p "$4" --arg r "$5" --argjson a "$6" --arg t "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    '{id:{S:$id},name:{S:$n},email:{S:$e},club:{S:$c},position:{S:$p},role:{S:$r},hasAccess:{BOOL:$a},createdAt:{S:$t},createdBy:{S:"deploy.sh"}}')"
}

add_test_user() { # key group club Name_With_Underscores Position_With_Underscores
  local EMAIL="$1@example.com" PW="Pr$(openssl rand -hex 6)x9"
  (umask 077; touch test-users.txt)
  aws cognito-idp admin-create-user --user-pool-id "$POOL_ID" --username "$EMAIL" --message-action SUPPRESS \
    --user-attributes Name=email,Value="$EMAIL" Name=email_verified,Value=true Name=custom:club,Value="$3" >/dev/null
  aws cognito-idp admin-set-user-password --user-pool-id "$POOL_ID" --username "$EMAIL" --password "$PW" --permanent
  aws cognito-idp admin-add-user-to-group --user-pool-id "$POOL_ID" --username "$EMAIL" --group-name "$2"
  put_member "${4//_/ }" "$EMAIL" "$3" "${5//_/ }" "$2" true
  echo "$1 $EMAIL $PW" >> test-users.txt
}

# Made-up demo profiles (bio, skills, who shares their email). Only fills profiles that are still empty.
seed_profiles() {
  local id email bio skills show
  while IFS='|' read -r email bio skills show; do
    id=$(aws dynamodb scan --table-name "$TABLE" --filter-expression "email = :e" \
      --expression-attribute-values "$(jq -nc --arg e "$email" '{":e":{S:$e}}')" --query 'Items[0].id.S' --output text)
    [[ -z "$id" || "$id" == None ]] && continue
    aws dynamodb update-item --table-name "$TABLE" --key "$(jq -nc --arg i "$id" '{id:{S:$i}}')" \
      --condition-expression "attribute_not_exists(bio)" \
      --update-expression "SET bio = :b, skills = :s, showEmail = :v, showPhone = :f" \
      --expression-attribute-values "$(jq -nc --arg b "$bio" --arg s "$skills" --argjson v "$show" \
        '{":b":{S:$b},":s":{L:($s|split(",")|map({S:.}))},":v":{BOOL:$v},":f":{BOOL:false}}')" >/dev/null 2>&1 || true
  done <<'PROFILES'
lucia.martin@example.com|Tesorera del club. Me interesan las finanzas de startups y el venture capital.|Finanzas,Fintech,Excel|true
pablo.serrano@example.com|Organizo los eventos del club y busco ponentes.|Eventos,Comunicación,Networking|false
marta.iglesias@example.com|Ingeniera industrial. Hardware y prototipado rápido.|Hardware,Prototipado,IoT|true
diego.navarro@example.com|Llevo las redes del club. Diseño y marca personal.|Marketing,Diseño,Redes sociales|false
sara.ortega@example.com|Presidenta del club de ICADE. Derecho y startups legaltech.|Legaltech,Derecho,Liderazgo|true
elena.castro@example.com|Salud digital y emprendimiento social.|Healthtech,Impacto social|false
hugo.romero@example.com|Busco alianzas con empresas para el club.|Partnerships,Ventas,Negociación|true
alvaro.gil@example.com|Desarrollador full-stack. Me gustan los hackathons.|Programación,IA,AWS|true
carmen.rubio@example.com|Finanzas y fintech. Presidenta del club de CUNEF.|Fintech,Finanzas,Inversión|false
nicolas.prieto@example.com|Eventos y comunidad.|Eventos,Comunidad|false
PROFILES
}

# Made-up demo events (from demo/events.json), only if the calendar is still empty.
seed_events() {
  local n
  n=$(aws dynamodb scan --table-name "$EVENTS_TABLE" --select COUNT --query Count --output text)
  [[ "$n" != 0 ]] && return 0
  jq -c '.[]' demo/events.json | while read -r ev; do
    aws dynamodb put-item --table-name "$EVENTS_TABLE" --item "$(jq -c --arg id "$(uuidgen | tr A-Z a-z)" \
      '{id:{S:$id},club:{S:.club},title:{S:.title},date:{S:.date},time:{S:(.time // "")},place:{S:.place},createdBy:{S:"deploy.sh"},createdAt:{S:(now|todate)}}' <<<"$ev")"
  done
}

# ---------- update-only modes ----------
publish_web() {
  # shellcheck disable=SC1090
  source "$STATE"
  [[ -n "${APP_ID:-}" ]] || { echo "  No website (SKIP_HOSTING was used). Open web/index.html locally."; return 0; }
  rm -f web.zip && (cd web && zip -q -r ../web.zip .)
  local JOB URL S i
  read -r JOB URL < <(aws amplify create-deployment --app-id "$APP_ID" --branch-name main \
    --query '[jobId, zipUploadUrl]' --output text)
  curl -sf -T web.zip -H "Content-Type: application/zip" "$URL" >/dev/null || die "website upload failed"
  aws amplify start-deployment --app-id "$APP_ID" --branch-name main --job-id "$JOB" >/dev/null
  for i in $(seq 1 40); do
    S=$(aws amplify get-job --app-id "$APP_ID" --branch-name main --job-id "$JOB" --query job.summary.status --output text)
    [[ "$S" == SUCCEED ]] && { echo "  website live: https://main.$APP_ID.amplifyapp.com"; return 0; }
    [[ "$S" == FAILED || "$S" == CANCELLED ]] && die "website deploy $S"
    sleep 3
  done
  die "website deploy took too long"
}

if [[ "$MODE" == web ]]; then
  [[ -f "$STATE" ]] || die "nothing deployed yet: run ./deploy.sh first"
  step "Uploading web/ again"; publish_web; exit 0
fi
if [[ "$MODE" == code ]]; then
  [[ -f "$STATE" ]] || die "nothing deployed yet: run ./deploy.sh first"
  step "Uploading lambda/ again"
  source "$STATE"; update_code
  echo "  done"; exit 0
fi
if [[ "$MODE" == upgrade ]]; then
  # Brings an existing deployment up to this version of the code, keeping its links, logins and data.
  [[ -f "$STATE" ]] || die "nothing deployed yet: run ./deploy.sh first"
  source "$STATE"
  step "Adding any missing tables"
  for t in "$REQ_TABLE" "$AUDIT_TABLE" "$EVENTS_TABLE"; do
    aws dynamodb describe-table --table-name "$t" >/dev/null 2>&1 && { echo "  $t already there"; continue; }
    aws dynamodb create-table --table-name "$t" --attribute-definitions AttributeName=id,AttributeType=S \
      --key-schema AttributeName=id,KeyType=HASH --billing-mode PAY_PER_REQUEST --tags Key=Project,Value="$P" >/dev/null
    aws dynamodb wait table-exists --table-name "$t"; echo "  created $t"
  done
  step "Making sure every role exists (adds Moderador if missing) and a moderator test login"
  ensure_groups
  grep -q "^moderator " test-users.txt 2>/dev/null || add_test_user moderator moderator UC3M Moderador_UC3M Comunicación
  [[ "$SEED_DEMO" == 1 ]] && { echo "  filling empty demo profiles and calendar"; seed_profiles; seed_events; }
  step "Updating the Lambda's permissions"
  write_policy "$(aws dynamodb describe-table --table-name "$TABLE" --query Table.TableArn --output text)" "$POOL_ID"
  sleep 8
  step "Uploading lambda/ and settings"
  update_code
  step "Updating API routes, CORS and rate limit"
  AUTH_ID=$(aws apigatewayv2 get-authorizers --api-id "$API_ID" --query 'Items[0].AuthorizerId' --output text)
  INT_ID=$(aws apigatewayv2 get-integrations --api-id "$API_ID" --query 'Items[0].IntegrationId' --output text)
  create_routes "$API_ID" "$AUTH_ID" "$INT_ID"
  aws apigatewayv2 update-api --api-id "$API_ID" \
    --cors-configuration 'AllowOrigins=*,AllowHeaders=authorization,content-type,AllowMethods=GET,POST,PUT,DELETE,OPTIONS,MaxAge=300' >/dev/null
  aws apigatewayv2 update-stage --api-id "$API_ID" --stage-name '$default' \
    --default-route-settings ThrottlingBurstLimit=20,ThrottlingRateLimit=10 >/dev/null
  step "Uploading web/"
  publish_web
  echo "  upgrade done"; exit 0
fi
[[ "$MODE" == all ]] || die "unknown option '$MODE' (use: nothing, code, web or upgrade)"

# ---------- 2. Safety checks before creating anything ----------
step "Checking nothing named $P-... exists yet"
[[ -f "$STATE" ]] && die "state.env exists: something is already deployed. Run ./teardown.sh first."
clash=""
for t in "$TABLE" "$REQ_TABLE" "$AUDIT_TABLE" "$EVENTS_TABLE"; do aws dynamodb describe-table --table-name "$t" >/dev/null 2>&1 && clash+=" table:$t"; done
aws iam get-role --role-name "$ROLE" >/dev/null 2>&1 && clash+=" iam-role"
aws lambda get-function --function-name "$FN" >/dev/null 2>&1 && clash+=" lambda"
[[ -n "$(aws cognito-idp list-user-pools --max-results 60 --query "UserPools[?Name=='$POOL'].Id" --output text)" ]] && clash+=" user-pool"
[[ -n "$(aws apigatewayv2 get-apis --query "Items[?Name=='$API'].ApiId" --output text)" ]] && clash+=" api"
[[ -n "$(aws amplify list-apps --query "apps[?name=='$APP'].appId" --output text)" ]] && clash+=" website"
[[ -z "$clash" ]] || die "already exists:$clash. Run P=$P ./teardown.sh first, or use another P."
echo "  OK"

trap 'echo; echo "Something failed. What was made so far is in state.env; run P=$P ./teardown.sh to clean up."' ERR
echo "# created by deploy.sh $(date '+%Y-%m-%d %H:%M')" > "$STATE"
save P "$P"; save ACCOUNT "$ACCOUNT"

# ---------- 3. Database ----------
step "DynamoDB tables $TABLE (members), $REQ_TABLE (join requests), $AUDIT_TABLE (activity log)"
for t in "$TABLE" "$REQ_TABLE" "$AUDIT_TABLE" "$EVENTS_TABLE"; do
  aws dynamodb create-table --table-name "$t" \
    --attribute-definitions AttributeName=id,AttributeType=S --key-schema AttributeName=id,KeyType=HASH \
    --billing-mode PAY_PER_REQUEST --tags Key=Project,Value="$P" >/dev/null
done
save TABLE "$TABLE"
for t in "$TABLE" "$REQ_TABLE" "$AUDIT_TABLE" "$EVENTS_TABLE"; do aws dynamodb wait table-exists --table-name "$t"; done
TABLE_ARN=$(aws dynamodb describe-table --table-name "$TABLE" --query Table.TableArn --output text)

# ---------- 4. Login ----------
step "Cognito user pool $POOL, groups sea-admin, club-admin, member"
POOL_ID=$(aws cognito-idp create-user-pool --pool-name "$POOL" --user-pool-tier LITE \
  --username-attributes email --admin-create-user-config AllowAdminCreateUserOnly=true \
  --schema Name=club,AttributeDataType=String,Mutable=true,StringAttributeConstraints="{MinLength=1,MaxLength=20}" \
  --policies 'PasswordPolicy={MinimumLength=10,RequireUppercase=true,RequireLowercase=true,RequireNumbers=true,RequireSymbols=false}' \
  --user-pool-tags Project="$P" --query UserPool.Id --output text)
save POOL_ID "$POOL_ID"
CLIENT_ID=$(aws cognito-idp create-user-pool-client --user-pool-id "$POOL_ID" --client-name "$CLIENT" \
  --no-generate-secret --explicit-auth-flows ALLOW_USER_PASSWORD_AUTH ALLOW_REFRESH_TOKEN_AUTH \
  --query UserPoolClient.ClientId --output text)
save CLIENT_ID "$CLIENT_ID"
ensure_groups

step "Test logins (passwords in test-users.txt, never in git) and their member records"
umask 077; : > test-users.txt
now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
while read -r key group club name position; do add_test_user "$key" "$group" "$club" "$name" "$position"; done <<'USERS'
sea-admin sea-admin UC3M Admin_SEA Coordinación_SEA
club-admin club-admin UC3M Admin_Club_UC3M Presidencia
moderator moderator UC3M Moderador_UC3M Comunicación
member member UC3M Miembro_UC3M Miembro
upm-admin club-admin UPM Admin_Club_UPM Presidencia
USERS
umask 022
if [[ "$SEED_DEMO" == 1 ]]; then
  echo "  adding made-up demo members"
  while read -r slug name club position; do
    put_member "${name//_/ }" "$slug@example.com" "$club" "${position//_/ }" member false
  done <<'DEMO'
lucia.martin Lucía_Martín UC3M Tesorería
pablo.serrano Pablo_Serrano UC3M Eventos
marta.iglesias Marta_Iglesias UPM Vicepresidencia
diego.navarro Diego_Navarro UPM Comunicación
sara.ortega Sara_Ortega ICADE Presidencia
javier.molina Javier_Molina ICADE Miembro
elena.castro Elena_Castro UCJC Presidencia
hugo.romero Hugo_Romero UCM Partnerships
irene.vidal Irene_Vidal UCM Miembro
alvaro.gil Álvaro_Gil UE Presidencia
carmen.rubio Carmen_Rubio CUNEF Presidencia
nicolas.prieto Nicolás_Prieto CUNEF Eventos
DEMO
  echo "  adding made-up demo profiles and calendar events"; seed_profiles; seed_events
  echo "  adding 2 made-up pending join requests"
  for r in "laura.perez|Laura Pérez|UC3M|Me interesa organizar eventos con el club" "tomas.vega|Tomás Vega|UPM|"; do
    IFS='|' read -r slug name club msg <<<"$r"
    aws dynamodb put-item --table-name "$REQ_TABLE" --item "$(jq -nc --arg id "$(uuidgen | tr A-Z a-z)" --arg n "$name" \
      --arg e "$slug@example.com" --arg c "$club" --arg m "$msg" --arg t "$now" \
      '{id:{S:$id},name:{S:$n},email:{S:$e},club:{S:$c},message:{S:$m},status:{S:"pending"},createdAt:{S:$t}}')"
  done
fi

# ---------- 5. Permission for the Lambda ----------
step "IAM role $ROLE (only its logs, table $TABLE and managing logins in pool $POOL)"
aws iam create-role --role-name "$ROLE" --tags Key=Project,Value="$P" \
  --assume-role-policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Principal\":{\"Service\":\"lambda.amazonaws.com\"},\"Action\":\"sts:AssumeRole\"}]}" >/dev/null
save ROLE "$ROLE"
write_policy "$TABLE_ARN" "$POOL_ID"
ROLE_ARN=$(aws iam get-role --role-name "$ROLE" --query Role.Arn --output text)

# ---------- 6. The rules (Lambda) ----------
step "Lambda function $FN (a new IAM role takes a few seconds to be usable, so it retries)"
(cd lambda && rm -f ../lambda.zip && zip -q -r ../lambda.zip .)
sleep 8
create_fn() {
  aws lambda create-function --function-name "$FN" --runtime nodejs22.x --architectures arm64 \
    --memory-size 128 --timeout 10 --handler index.handler --role "$ROLE_ARN" --zip-file fileb://lambda.zip \
    --environment "$(lambda_env "$POOL_ID")" --tags Project="$P" >/dev/null 2>lambda-err.txt \
  || { grep -q "cannot be assumed" lambda-err.txt || cat lambda-err.txt >&2; return 1; }
}
retry 8 5 create_fn || die "could not create Lambda: $(cat lambda-err.txt)"
rm -f lambda-err.txt
save FN "$FN"
aws lambda wait function-active-v2 --function-name "$FN"
FN_ARN=$(aws lambda get-function --function-name "$FN" --query Configuration.FunctionArn --output text)

# ---------- 7. The API ----------
step "HTTP API $API with Cognito token check"
API_ID=$(aws apigatewayv2 create-api --name "$API" --protocol-type HTTP \
  --cors-configuration 'AllowOrigins=*,AllowHeaders=authorization,content-type,AllowMethods=GET,POST,PUT,DELETE,OPTIONS,MaxAge=300' \
  --tags Project="$P" --query ApiId --output text)
save API_ID "$API_ID"
AUTH_ID=$(aws apigatewayv2 create-authorizer --api-id "$API_ID" --name cognito --authorizer-type JWT \
  --identity-source '$request.header.Authorization' \
  --jwt-configuration "Audience=$CLIENT_ID,Issuer=https://cognito-idp.$AWS_REGION.amazonaws.com/$POOL_ID" \
  --query AuthorizerId --output text)
INT_ID=$(aws apigatewayv2 create-integration --api-id "$API_ID" --integration-type AWS_PROXY \
  --integration-uri "$FN_ARN" --payload-format-version 2.0 --query IntegrationId --output text)
create_routes "$API_ID" "$AUTH_ID" "$INT_ID"
# Rate limit for the whole API (protects the public form and the free tier).
aws apigatewayv2 create-stage --api-id "$API_ID" --stage-name '$default' --auto-deploy \
  --default-route-settings ThrottlingBurstLimit=20,ThrottlingRateLimit=10 >/dev/null
aws lambda add-permission --function-name "$FN" --statement-id apigw --action lambda:InvokeFunction \
  --principal apigateway.amazonaws.com --source-arn "arn:aws:execute-api:$AWS_REGION:$ACCOUNT:$API_ID/*" >/dev/null
API_URL="https://$API_ID.execute-api.$AWS_REGION.amazonaws.com"
save API_URL "$API_URL"

cat > web/config.js <<EOF
// written by deploy.sh: public IDs only, no secrets
window.APP_CONFIG = { region: "$AWS_REGION", clientId: "$CLIENT_ID", apiUrl: "$API_URL" };
EOF

# ---------- 8. Website ----------
if [[ "${SKIP_HOSTING:-}" == 1 ]]; then
  step "No public website (SKIP_HOSTING=1). Open web/index.html locally."
else
  step "Amplify Hosting website $APP (public link)"
  APP_ID=$(aws amplify create-app --name "$APP" --platform WEB --tags Project="$P" --query app.appId --output text)
  save APP_ID "$APP_ID"
  aws amplify create-branch --app-id "$APP_ID" --branch-name main >/dev/null
  publish_web
fi

trap - ERR
step "DONE"
echo "  Website:    ${APP_ID:+https://main.$APP_ID.amplifyapp.com}"
echo "  API:        $API_URL"
echo "  Test logins: test-users.txt"
echo "  Created:    tables $TABLE $REQ_TABLE $AUDIT_TABLE, user pool $POOL ($POOL_ID), IAM role $ROLE, Lambda $FN, API $API ($API_ID)${APP_ID:+, website $APP ($APP_ID)}"
echo "  Check it:   ./test.sh      Delete all: P=$P ./teardown.sh"
