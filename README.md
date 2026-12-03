# Member database with roles (AWS)

A small web app where people sign in, **admins** add, edit and remove members, and **members** can only view the list.

Features: sign-in with roles (Cognito groups), member list with search, counts per role, add and edit in a pop-up form,
remove with confirmation, "You" marker on your own record, input checks (required first field, valid email),
who created or last edited each record, and a layout that works on a phone.

Two kinds of "role" (keep them apart when you explain it):
- **Login role** = the Cognito group (`admin` or `member`). It decides what you may do. Only this is enforced, on the server.
- **Role field** on a member record = information shown in the list.

```
Browser (web/index.html, hosted on Amplify)
   | 1. email + password  ->  Amazon Cognito  ->  login token (says: admin or member)
   | 2. request + token   ->  API Gateway (HTTP API) checks the token
   |                             -> AWS Lambda (lambda/index.mjs) applies the role rules
   |                                  -> Amazon DynamoDB table (the member list)
```

## AWS services used

| Service | Why |
|---|---|
| Amazon Cognito | Sign-in, with groups `admin` and `member` as roles |
| Amazon API Gateway (HTTP API, JWT authorizer) | Only lets requests with a valid Cognito token through |
| AWS Lambda (Node.js 22, arm64) | The rules: everyone signed in can view, only admins can add, edit, remove |
| Amazon DynamoDB (on-demand) | Stores the members |
| AWS Amplify Hosting | Public https website |
| AWS IAM | One role so the Lambda may use only its table and its logs |
| Amazon CloudWatch Logs | Lambda error logs |

Region: eu-north-1 (Stockholm). Cost for a demo: $0 (free tier).

## Use it

```bash
P=myname ./deploy.sh      # create everything (about 2 minutes), prints the website link
./test.sh                 # 18 automatic checks: logins, roles, CORS, website
./deploy.sh web           # after editing web/index.html
./deploy.sh code          # after editing lambda/index.mjs
P=myname ./teardown.sh    # delete everything and check nothing is left
```

Needs: AWS CLI v2 signed in with profile `hackathon` (the script opens the sign-in page if it has expired), plus `zip`, `curl`, `openssl`, `jq`.

**Change the member fields** without touching code: `FIELDS="name,email,team,role:admin|member" P=myname ./deploy.sh`
(first field is required, `key:a|b` makes a drop-down). To change fields after deploying: `FIELDS=... ./deploy.sh code`.

Test logins (`admin@example.com`, `member@example.com`) are created with random passwords in `test-users.txt`, which is never committed.

## Files

- `deploy.sh`, `teardown.sh`, `test.sh`: create, delete, check
- `lambda/index.mjs`: API rules
- `web/index.html`: the page (`web/config.js` is written by deploy.sh and holds only public IDs)
- `EVENT-CHECKLIST.md`: step-by-step plan and prompts for the hackathon

## API

All routes need `Authorization: Bearer <Cognito ID token>`.

| Route | Who | What |
|---|---|---|
| `GET /me` | everyone signed in | your email, groups, and the field list |
| `GET /members` | everyone signed in | all members |
| `POST /members` | admin | add a member |
| `PUT /members/{id}` | admin | edit a member |
| `DELETE /members/{id}` | admin | remove a member |

## Add a real person as admin or member

```bash
aws cognito-idp admin-create-user --user-pool-id <POOL_ID from state.env> --username person@example.com \
  --user-attributes Name=email,Value=person@example.com Name=email_verified,Value=true
aws cognito-idp admin-add-user-to-group --user-pool-id <POOL_ID> --username person@example.com --group-name admin
```
Cognito emails them a temporary password (the page does not handle the "choose a new password" step,
so for a demo set one with `admin-set-user-password --permanent`).
