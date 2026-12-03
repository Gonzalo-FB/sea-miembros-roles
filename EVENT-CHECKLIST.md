# Event checklist: SEA member database with roles

Fri 4 Dec 2026, 18:00 to 20:00. Open Claude Code in the `~/hackathon` folder.

**First, at 18:00, ask the organisers one question: "Can we use code we prepared before the event?"**
- If yes, follow **Plan A** (the prepared app, live in about 10 minutes).
- If no, follow **Plan B** (rebuild from scratch with prompts, base app live in about 45 to 60 minutes).

## Before you leave home

- [ ] Laptop charged, charger packed
- [ ] Claude Code opens in `~/hackathon`
- [ ] Ask Claude: "Check I'm signed in to AWS with profile hackathon and that it is not root" (sign-in expires, so redo it at 18:00 anyway)
- [ ] Rahul has the GitHub account name you will share the repository with

## What we build (same in both plans)

| Piece | AWS service |
|---|---|
| Sign-in, roles Admin SEA / Admin de club / Moderador / Miembro | Amazon Cognito (user pool, 4 groups, custom attribute `club`) |
| Members, join requests, activity log | Amazon DynamoDB (3 on-demand tables) |
| Permission rules per role and club, creating logins | AWS Lambda (Node.js 22) |
| Only signed-in requests get through | Amazon API Gateway HTTP API with JWT authorizer |
| Lambda permission (only its tables, logs and user pool) | AWS IAM (one role) |
| Public website | AWS Amplify Hosting (zip upload, no GitHub needed) |

Region eu-north-1 for everything. Cost $0.

---

## Plan A: use the prepared app (live in about 10 minutes)

The full app is already built and tested in the private repo `Gonzalo-FB/hackathon-prep`.
At the event you only deploy it fresh, add one or two things, and submit.

| Time | Step |
|---|---|
| 18:00 | Prompt A1: sign in, get the code (5 min) |
| 18:05 | Prompt A2: deploy with prefix `sea`, run the checks (10 min) |
| 18:15 | Try it with Rahul on both laptops and phones. Note anything to fix. |
| 18:30 | Prompt A3: one or two extras from the brief, one at a time (max 60 min) |
| 19:30 | Prompt A4: make the repo public and submit (15 min). Texts are ready in SUBMISSION.md |
| 19:45 | Freeze. Practise the 1-minute demo in SUBMISSION.md. |
| After judging | Prompt CLEAN |

**A1 (start)**
```
Read CLAUDE.md. Check I'm signed in to AWS with profile hackathon (run "aws login
--profile hackathon" if it expired, I'll approve it in the browser) and that it's not root.
Then copy ~/hackathon-practice into this folder (the git history too), without state.env,
test-users.txt, zip files or web/config.js. Run node --test tests/*.test.mjs.
```

**A2 (deploy)**
```
I approve these resources with prefix "sea": Cognito pool, 3 DynamoDB tables, Lambda,
HTTP API, the one IAM role limited to those tables, its logs and that user pool, and a
public Amplify website. Run P=sea ./deploy.sh then ./test.sh, then check the page in your
built-in browser on 127.0.0.1 as sea-admin, club-admin and member. Give me the link and
the test logins.
```

**A3 (extras, one at a time)**
```
Add [feature, e.g. "member profile editing" / "club statistics page" / "email to a club"].
Keep it simple, update test.sh and the unit tests, run ./deploy.sh upgrade (keeps the link,
logins and data), then node --test tests/*.test.mjs and ./test.sh.
```

**A4 (repository and submission)**
```
Check git status shows no state.env, test-users.txt or config.js, and no passwords or account
IDs in the code. Commit, then create a PUBLIC GitHub repo "sea-miembros-roles" under
Gonzalo-FB and push (I approve making it public). Update the live link in README.md.
Then show me the texts from SUBMISSION.md with the real links filled in.
```
Then paste them into the "Entrega del proyecto" form and pick "Base de datos de miembros con roles".

---

## Plan B: rebuild from scratch (no pre-made code)

The prompts describe the exact design that worked in practice, so Claude doesn't have to guess.

| Time | Step |
|---|---|
| 18:00 | Prompt B1 (5 min) |
| 18:05 | Read the brief, pick fields (10 min) |
| 18:15 | Prompts B2 to B4 (35 to 45 min) |
| 19:00 | Prompt B5, test, fix (15 min) |
| 19:15 | One extra feature only if everything works |
| 19:30 | Prompt B6 submission (15 min) |
| 19:45 | Freeze. Practise the demo. |
| After judging | Prompt CLEAN |

**B1 (start)**
```
Read CLAUDE.md. Run aws sts get-caller-identity with profile hackathon; if the sign-in
expired, run "aws login --profile hackathon" and I'll approve it in the browser.
Confirm it's not root. Then create .gitignore with: state.env, test-users.txt, *.zip, web/config.js
```

**B2 (backend plan + approval)**
```
We're building SEA's member database with roles (SEA = Spanish Entrepreneurship Association,
clubs UC3M, UPM, ICADE, UCJC, UCM, UE, CUNEF). Spanish UI.
Data: member records with name, email, club, position (cargo), role, hasAccess.
Roles = Cognito groups: sea-admin (manages all clubs), club-admin (manages only own club,
cannot touch or create sea-admins), member (views; sees emails only of own club).
Design: Cognito user pool (tier LITE, email sign-in, admin-only sign-up, custom attribute
"club", the 3 groups, app client without secret with ALLOW_USER_PASSWORD_AUTH), DynamoDB
on-demand table with key "id", one Node.js 22 arm64 Lambda, an HTTP API with a Cognito JWT
authorizer (audience = app client id) and CORS for *, routes GET /me, GET /members,
POST /members, PUT /members/{id}, DELETE /members/{id}, POST and DELETE /members/{id}/access
(create or remove the Cognito login for that member, keeping group and club in sync).
The Lambda reads cognito:groups (arrives as a string like "[club-admin]") and custom:club
from the token. All rules are checked on the server.
Write it as one bash script deploy.sh using the AWS CLI, prefix "sea", tag Project=sea,
saving every ID to state.env, and a teardown.sh that deletes everything by name and checks
nothing is left. I approve: Cognito pool, DynamoDB table, Lambda, HTTP API, one IAM role
for the Lambda limited to that table, its log group and admin actions on that user pool,
and a public Amplify website.
```

**B3 (known traps, paste with B2 or right after)**
```
Avoid these known problems: (1) a new IAM role can't be used by Lambda for a few seconds,
so wait and retry create-function up to 8 times; (2) create test users sea-admin@, club-admin@
(UC3M), member@ (UC3M), upm-admin@ (UPM), all @example.com, with admin-set-user-password
--permanent, random passwords saved only in test-users.txt, plus their member records;
(2b) the page must handle NEW_PASSWORD_REQUIRED (RespondToAuthChallenge with USERNAME =
ChallengeParameters.USER_ID_FOR_SRP) for people given access later; (2c) pass Lambda env
vars as JSON because the clubs list has commas; (3) let the HTTP API's CORS
settings answer the browser's OPTIONS pre-check, don't add an OPTIONS route; (4) the web
page is one plain HTML file with no libraries, signing in by calling Cognito InitiateAuth
with fetch and sending the IdToken as "Authorization: Bearer"; (5) host it with Amplify
create-app + create-branch main + create-deployment zip upload + start-deployment.
```

**B4 (run it)**
```
Run deploy.sh. If a step fails, fix the script, run teardown.sh, and run deploy.sh again.
Give me the website link.
```

**B5 (test)**
```
Write test.sh that signs in as the 4 test users and checks: no token gets 401, sea-admin can
manage any club, club-admin only own club and never sea-admins, member only views and sees
other clubs' emails blank, give access then first login with new password works, role change
reaches the login, remove access blocks login, CORS pre-check gets 204, website
returns 200. Run it, then test the page in your built-in browser on 127.0.0.1 as both users.
```

**B6 (repository and submission, both plans)**
```
Write README.md: what the app does, a simple text architecture diagram, the AWS services
used and why, how to deploy and delete, and the live link. No passwords or keys. Check
git status shows no state.env, test-users.txt or config.js. Make a git repository and
commit, then ask me before creating the GitHub repository and pushing. Also give me a
3 sentence description and the list of AWS services for the submission form.
```

**CLEAN (after judging)**
```
Run P=sea ./teardown.sh and show me that nothing named sea- is left in eu-north-1.
Then ask me before deleting the practice- deployment (P=practice ./teardown.sh in ~/hackathon-practice).
```

---

## Problems found in practice and their fixes

1. **AWS sign-in expires.** Fix: `aws login --profile hackathon`, approve in the browser (1 minute). `deploy.sh` now does this by itself.
2. **The Lambda needs an IAM role**, which needs your yes. Fix: the approval is written into prompts A2 and B2.
3. **A new IAM role takes a few seconds to work.** Fix: wait and retry (in the kit, and in prompt B3).
4. **Making the website public needs your yes.** Fix: in prompts A2 and B2.
5. **Playwright (browser test tool) isn't installed on your Mac.** Fix: Claude tests the page with its built-in browser at 127.0.0.1.
6. **Deleting a DynamoDB table takes a few seconds**, so building again straight away could clash with the old table. Precaution: teardown waits until it is really gone, and deploy refuses to start if anything with the same name exists.
7. **Lists with commas clash with the AWS CLI short format** (the clubs list in the Lambda settings). Precaution: settings are passed as JSON.
8. **The AWS "find by tag" list shows deleted things for a few minutes.** Not a real problem: asking each service directly is the true answer, and teardown checks that way.

## Practice log

See the bottom of this file for the timed runs.

## Dress rehearsal (3 Dec, 20:32)

Fresh clone of the repo → unit tests 10/10 → `deploy.sh` with a new prefix → live in 2 min 12 s →
`test.sh` 60/60 → `teardown.sh` → nothing left. Whole cycle under 5 minutes.

## Second dress rehearsal (3 Dec, 21:15) with Moderador, profiles and smart search

Fresh clone → unit tests 19/19 → `deploy.sh` (new prefix) → `test.sh` 85/85 → `teardown.sh` → nothing left.
