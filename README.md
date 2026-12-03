# Member database with roles (AWS)

A small web app where people sign in, **admins** add and remove members, and **members** can only view the list.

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
| AWS Lambda (Node.js 22, arm64) | The rules: everyone signed in can view, only admins can change |
| Amazon DynamoDB (on-demand) | Stores the members |
| AWS Amplify Hosting | Public https website |
| AWS IAM | One role so the Lambda may use only its table and its logs |
| Amazon CloudWatch Logs | Lambda error logs |

Region: eu-north-1 (Stockholm). Cost for a demo: $0 (free tier).

## Use it

```bash
P=myname ./deploy.sh      # create everything (about 2 minutes), prints the website link
./test.sh                 # 13 automatic checks: logins, roles, CORS, website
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
