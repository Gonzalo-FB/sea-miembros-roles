#!/usr/bin/env bash
# Member database with roles: creates everything on AWS (region eu-north-1).
#
#   ./deploy.sh          create everything (about 2 minutes)
#   ./deploy.sh code     upload changed lambda/index.mjs (and FIELDS) again
#   ./deploy.sh web      upload changed web/ folder again
#
# Settings (put them before the command, e.g.  P=sea ./deploy.sh):
#   P=practice                       name prefix for every resource
#   FIELDS="name,email,role:admin|member"   fields of a member record (first one required,
#                                    "key:a|b" makes a drop-down)
#   SKIP_HOSTING=1                   no public website, open web/index.html locally instead
#
# Every resource is called "$P-..." and tagged Project=$P. Delete all with ./teardown.sh
set -Eeuo pipefail
cd "$(dirname "$0")"

P="${P:-practice}"
FIELDS="${FIELDS:-name,email,role:admin|member}"
export AWS_PROFILE="${AWS_PROFILE:-hackathon}" AWS_REGION="eu-north-1" AWS_DEFAULT_REGION="eu-north-1" AWS_PAGER=""
MODE="${1:-all}"

TABLE="$P-members"; POOL="$P-members-pool"; CLIENT="$P-web"; ROLE="$P-members-lambda-role"
FN="$P-members-api"; API="$P-members-api"; APP="$P-members-web"; STATE=state.env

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
  (cd lambda && rm -f ../lambda.zip && zip -q -r ../lambda.zip .)
  aws lambda update-function-code --function-name "$FN" --zip-file fileb://lambda.zip >/dev/null
  aws lambda wait function-updated-v2 --function-name "$FN"
  aws lambda update-function-configuration --function-name "$FN" \
    --environment "Variables={TABLE_NAME=$TABLE,FIELDS=$FIELDS}" >/dev/null
  aws lambda wait function-updated-v2 --function-name "$FN"
  echo "  done"; exit 0
fi
[[ "$MODE" == all ]] || die "unknown option '$MODE' (use: nothing, code or web)"

# ---------- 2. Safety checks before creating anything ----------
step "Checking nothing named $P-... exists yet"
[[ -f "$STATE" ]] && die "state.env exists: something is already deployed. Run ./teardown.sh first."
clash=""
aws dynamodb describe-table --table-name "$TABLE" >/dev/null 2>&1 && clash+=" table"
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
step "DynamoDB table $TABLE"
aws dynamodb create-table --table-name "$TABLE" \
  --attribute-definitions AttributeName=id,AttributeType=S --key-schema AttributeName=id,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST --tags Key=Project,Value="$P" >/dev/null
save TABLE "$TABLE"
aws dynamodb wait table-exists --table-name "$TABLE"
TABLE_ARN=$(aws dynamodb describe-table --table-name "$TABLE" --query Table.TableArn --output text)

# ---------- 4. Login ----------
step "Cognito user pool $POOL, groups admin + member"
POOL_ID=$(aws cognito-idp create-user-pool --pool-name "$POOL" --user-pool-tier LITE \
  --username-attributes email --admin-create-user-config AllowAdminCreateUserOnly=true \
  --policies 'PasswordPolicy={MinimumLength=10,RequireUppercase=true,RequireLowercase=true,RequireNumbers=true,RequireSymbols=false}' \
  --user-pool-tags Project="$P" --query UserPool.Id --output text)
save POOL_ID "$POOL_ID"
CLIENT_ID=$(aws cognito-idp create-user-pool-client --user-pool-id "$POOL_ID" --client-name "$CLIENT" \
  --no-generate-secret --explicit-auth-flows ALLOW_USER_PASSWORD_AUTH ALLOW_REFRESH_TOKEN_AUTH \
  --query UserPoolClient.ClientId --output text)
save CLIENT_ID "$CLIENT_ID"
for g in admin member; do aws cognito-idp create-group --user-pool-id "$POOL_ID" --group-name "$g" >/dev/null; done

step "Test users admin@example.com and member@example.com (passwords in test-users.txt, not in git)"
umask 077; : > test-users.txt
for who in admin member; do
  EMAIL="$who@example.com"; PW="Pr$(openssl rand -hex 6)x9"
  aws cognito-idp admin-create-user --user-pool-id "$POOL_ID" --username "$EMAIL" \
    --user-attributes Name=email,Value="$EMAIL" Name=email_verified,Value=true --message-action SUPPRESS >/dev/null
  aws cognito-idp admin-set-user-password --user-pool-id "$POOL_ID" --username "$EMAIL" --password "$PW" --permanent
  aws cognito-idp admin-add-user-to-group --user-pool-id "$POOL_ID" --username "$EMAIL" --group-name "$who"
  echo "$who $EMAIL $PW" >> test-users.txt
done
umask 022

# ---------- 5. Permission for the Lambda ----------
step "IAM role $ROLE (may only write its logs and use table $TABLE)"
aws iam create-role --role-name "$ROLE" --tags Key=Project,Value="$P" \
  --assume-role-policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Principal\":{\"Service\":\"lambda.amazonaws.com\"},\"Action\":\"sts:AssumeRole\"}]}" >/dev/null
save ROLE "$ROLE"
aws iam put-role-policy --role-name "$ROLE" --policy-name "$P-members-access" --policy-document "{
  \"Version\":\"2012-10-17\",\"Statement\":[
   {\"Effect\":\"Allow\",\"Action\":[\"logs:CreateLogGroup\",\"logs:CreateLogStream\",\"logs:PutLogEvents\"],
    \"Resource\":\"arn:aws:logs:$AWS_REGION:$ACCOUNT:log-group:/aws/lambda/$FN:*\"},
   {\"Effect\":\"Allow\",\"Action\":[\"dynamodb:Scan\",\"dynamodb:GetItem\",\"dynamodb:PutItem\",\"dynamodb:DeleteItem\"],
    \"Resource\":\"$TABLE_ARN\"}]}"
ROLE_ARN=$(aws iam get-role --role-name "$ROLE" --query Role.Arn --output text)

# ---------- 6. The rules (Lambda) ----------
step "Lambda function $FN (a new IAM role takes a few seconds to be usable, so it retries)"
(cd lambda && rm -f ../lambda.zip && zip -q -r ../lambda.zip .)
sleep 8
create_fn() {
  aws lambda create-function --function-name "$FN" --runtime nodejs22.x --architectures arm64 \
    --memory-size 128 --timeout 10 --handler index.handler --role "$ROLE_ARN" --zip-file fileb://lambda.zip \
    --environment "Variables={TABLE_NAME=$TABLE,FIELDS=$FIELDS}" --tags Project="$P" >/dev/null 2>lambda-err.txt \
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
for r in "GET /me" "GET /members" "POST /members" "PUT /members/{id}" "DELETE /members/{id}"; do
  aws apigatewayv2 create-route --api-id "$API_ID" --route-key "$r" --authorization-type JWT \
    --authorizer-id "$AUTH_ID" --target "integrations/$INT_ID" >/dev/null
done
aws apigatewayv2 create-stage --api-id "$API_ID" --stage-name '$default' --auto-deploy >/dev/null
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
echo "  Created:    table $TABLE, user pool $POOL ($POOL_ID), IAM role $ROLE, Lambda $FN, API $API ($API_ID)${APP_ID:+, website $APP ($APP_ID)}"
echo "  Check it:   ./test.sh      Delete all: P=$P ./teardown.sh"
