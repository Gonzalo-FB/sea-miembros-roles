# SEA · Directorio de miembros

Member database with roles for **SEA (Spanish Entrepreneurship Association)**, the platform that brings together
the university entrepreneurship clubs of Madrid: UC3M, UPM, ICADE, UCJC, UCM, Universidad Europea and CUNEF.
Built on AWS, serverless, in Spanish.

## What it does

| Role (login) | Can do |
|---|---|
| **Admin SEA** (`sea-admin`) | Manage members of every club, name club admins and SEA admins, give or remove platform access |
| **Admin de club** (`club-admin`) | Manage the members of **their own club** only (add, edit, remove, give or remove access). Cannot touch SEA admins or create them |
| **Miembro** (`member`) | View the directory. Sees emails only for their own club |

Features: sign-in with Cognito, first-login "choose your password" step, directory with filter by club and role,
search, counts, add and edit in a dialog, remove and revoke with confirmation, "Tú" marker, audit fields
(`createdBy`, `updatedBy`, `accessGivenBy`), phone-friendly layout. Every rule is enforced on the server;
the page only hides buttons you can't use.

**Giving access**: a member record can exist without a login. "Dar acceso" creates the Cognito login with the
record's role and club. With `DEMO_MODE=1` (default) no email is sent and the temporary password is shown on
screen; with `DEMO_MODE=0` Cognito emails it. Changing someone's role or club updates their login too.

## How it works

```
Browser (web/index.html on Amplify Hosting)
  1. email + password ──> Amazon Cognito ──> ID token (groups = role, custom:club = club)
  2. request + token  ──> API Gateway HTTP API (JWT authorizer: rejects missing/invalid tokens)
                             └─> AWS Lambda (lambda/index.mjs): role + club permission checks
                                   ├─> Amazon DynamoDB: member records
                                   └─> Cognito admin API: create/remove logins, sync role and club
```

## AWS services used

| Service | Why |
|---|---|
| Amazon Cognito | Sign-in; groups `sea-admin`, `club-admin`, `member`; custom attribute `club` |
| Amazon API Gateway (HTTP API + JWT authorizer) | Only signed-in requests reach the code |
| AWS Lambda (Node.js 22, arm64) | Permission rules and data access |
| Amazon DynamoDB (on-demand) | Member records |
| AWS Amplify Hosting | Public https website |
| AWS IAM | One role: the Lambda may only use its table, its logs and its own user pool |
| Amazon CloudWatch Logs | Lambda logs |

Region: eu-north-1 (Stockholm). Cost for a demo: $0 (free tier).

## Deploy, test, delete

```bash
P=sea ./deploy.sh        # create everything (about 2 minutes), prints the link
./test.sh                # 40+ end-to-end checks of every role and rule
./deploy.sh web          # after editing web/index.html
./deploy.sh code         # after editing lambda/index.mjs
P=sea ./teardown.sh      # delete everything and check nothing is left
```

Options: `CLUBS="UC3M,UPM,..."`, `DEMO_MODE=0` (real invitation emails), `SEED_DEMO=0` (no made-up demo members),
`SKIP_HOSTING=1` (no public site). Needs AWS CLI v2 with profile `hackathon` (the script opens the sign-in page if
it has expired), plus `zip`, `curl`, `openssl`, `jq`.

Test logins (`sea-admin@`, `club-admin@` (UC3M), `member@` (UC3M), `upm-admin@` (UPM), all `@example.com`) get
random passwords in `test-users.txt`, which is never committed. Demo members are made-up people with
`@example.com` addresses.

## API

All routes need `Authorization: Bearer <Cognito ID token>`.

| Route | Who |
|---|---|
| `GET /me` | everyone: your role, club, clubs list |
| `GET /members` | everyone (members get other clubs' emails blanked) |
| `POST /members` | sea-admin, club-admin (own club) |
| `PUT /members/{id}` | sea-admin, club-admin (own club, not sea-admins) |
| `DELETE /members/{id}` | same as edit; not yourself |
| `POST /members/{id}/access` | same as edit: create login |
| `DELETE /members/{id}/access` | same as edit; not yourself: remove login |

## Files

- `deploy.sh`, `teardown.sh`, `test.sh`
- `lambda/index.mjs`: API and permission rules
- `web/index.html`: the whole front end, no libraries (`web/config.js` is written by deploy.sh, public IDs only)
- `EVENT-CHECKLIST.md`: plan and prompts for the hackathon
