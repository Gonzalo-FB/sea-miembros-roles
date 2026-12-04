#!/usr/bin/env bash
# Deletes everything deploy.sh made, found by name ($P-...), then checks nothing is left.
# Works even if state.env is lost. Safe to run twice.   Usage: P=practice ./teardown.sh
set -uo pipefail
cd "$(dirname "$0")"
if [[ -f state.env ]]; then source state.env; fi
P="${P:-practice}"
export AWS_PROFILE="${AWS_PROFILE:-hackathon}" AWS_REGION="eu-north-1" AWS_DEFAULT_REGION="eu-north-1" AWS_PAGER=""
TABLE="$P-members"; POOL="$P-members-pool"; ROLE="$P-members-lambda-role"
FN="$P-members-api"; API="$P-members-api"; APP="$P-members-web"

ARN=$(aws sts get-caller-identity --query Arn --output text 2>/dev/null) || {
  echo "Sign-in expired, opening browser..."; aws login --profile "$AWS_PROFILE" --region "$AWS_REGION" || exit 1; }
[[ "${ARN:-}" == *":root" ]] && { echo "STOPPED: signed in as root"; exit 1; }

gone() { echo "  deleted: $1"; }
echo "== $(date +%H:%M:%S) Deleting everything named $P-... in $AWS_REGION"

for id in $(aws amplify list-apps --query "apps[?name=='$APP'].appId" --output text); do
  aws amplify delete-app --app-id "$id" >/dev/null && gone "website $APP ($id)"; done
for id in $(aws apigatewayv2 get-apis --query "Items[?Name=='$API'].ApiId" --output text); do
  aws apigatewayv2 delete-api --api-id "$id" && gone "API $API ($id)"; done
aws lambda delete-function --function-name "$FN" >/dev/null 2>&1 && gone "Lambda $FN"
aws logs delete-log-group --log-group-name "/aws/lambda/$FN" 2>/dev/null && gone "log group /aws/lambda/$FN"
if aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
  for pol in $(aws iam list-role-policies --role-name "$ROLE" --query PolicyNames --output text); do
    aws iam delete-role-policy --role-name "$ROLE" --policy-name "$pol" && gone "role policy $pol"; done
  for pol in $(aws iam list-attached-role-policies --role-name "$ROLE" --query 'AttachedPolicies[].PolicyArn' --output text); do
    aws iam detach-role-policy --role-name "$ROLE" --policy-arn "$pol"; done
  aws iam delete-role --role-name "$ROLE" && gone "IAM role $ROLE"
fi
for id in $(aws cognito-idp list-user-pools --max-results 60 --query "UserPools[?Name=='$POOL'].Id" --output text); do
  aws cognito-idp delete-user-pool --user-pool-id "$id" && gone "user pool $POOL ($id) with its users and groups"; done
for t in "$TABLE" "$P-requests" "$P-audit" "$P-events"; do
  if aws dynamodb delete-table --table-name "$t" >/dev/null 2>&1; then
    echo "  waiting for table $t to finish deleting..."
    aws dynamodb wait table-not-exists --table-name "$t" && gone "table $t"
  fi
done

echo "== Checking nothing is left"
left=""
[[ -n "$(aws amplify list-apps --query "apps[?name=='$APP'].appId" --output text)" ]] && left+=" website"
[[ -n "$(aws apigatewayv2 get-apis --query "Items[?Name=='$API'].ApiId" --output text)" ]] && left+=" api"
aws lambda get-function --function-name "$FN" >/dev/null 2>&1 && left+=" lambda"
[[ -n "$(aws logs describe-log-groups --log-group-name-prefix "/aws/lambda/$FN" --query 'logGroups[].logGroupName' --output text)" ]] && left+=" log-group"
aws iam get-role --role-name "$ROLE" >/dev/null 2>&1 && left+=" iam-role"
[[ -n "$(aws cognito-idp list-user-pools --max-results 60 --query "UserPools[?Name=='$POOL'].Id" --output text)" ]] && left+=" user-pool"
for t in "$TABLE" "$P-requests" "$P-audit" "$P-events"; do aws dynamodb describe-table --table-name "$t" >/dev/null 2>&1 && left+=" table:$t"; done
rm -f state.env test-users.txt lambda.zip web.zip lambda-err.txt web/config.js
if [[ -n "$left" ]]; then echo "  STILL THERE:$left  (run ./teardown.sh again)"; exit 1; fi
echo "  Nothing named $P-... left. Done at $(date +%H:%M:%S)."
