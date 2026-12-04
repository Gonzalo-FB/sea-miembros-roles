# SEA · Directorio de miembros

> **Hackathon AWS UC3M x SEA (4 Dec 2026)** · Main module: *Base de datos de miembros con roles*.
> Prepared in the days before the event (the commit history is the real one) and finished at the hackathon.

## Start here: one link

**https://main.d2c82kxv92n57l.amplifyapp.com** (public SEA landing page). From it you reach every part:

| Part | Live link | Code in this repo |
|---|---|---|
| Web pública / landing (module 1) | https://main.d2c82kxv92n57l.amplifyapp.com | `landing/` |
| Directorio de miembros con roles (module 3) + Solicitudes | https://main.d182bmt62o12et.amplifyapp.com | `web/`, `lambda/` |
| Panel de cuotas + pagos demo (module 5) | https://cuotas.d182bmt62o12et.amplifyapp.com/cuotas.html | `web/cuotas.html`, `lambda/` |
| Avisos entre clubs (module 6) | https://main.d21t1p7o2f0jda.amplifyapp.com | `avisos/` |

All of it runs in AWS eu-north-1 with one shared login (Cognito). Full map of branches and AWS resources: [`docs/MAPA.md`](docs/MAPA.md).

Member database with roles for **SEA (Spanish Entrepreneurship Association)**, the platform that brings together
the university entrepreneurship clubs of Madrid: UC3M, UPM, ICADE, UCJC, UCM, Universidad Europea and CUNEF.
Built on AWS, serverless, in Spanish.

## What it does

| Role (login) | Can do |
|---|---|
| **Admin SEA** (`sea-admin`) | Manage members of every club, name club admins and SEA admins, give or remove platform access |
| **Admin de club** (`club-admin`) | Manage the members of **their own club** only (add, edit, remove, give or remove access). Cannot touch SEA admins or create them |
| **Miembro** (`member`) | View the directory. Sees emails only for their own club |

Features:
- Sign-in with Cognito, including the first-login "elige tu contraseña" step
- Directory across all 7 clubs: filter by club and role, search, counts, "Tú" marker, phone-friendly layout
- Add, edit, remove members; give or remove platform access; role and club changes update the login
- **Join requests**: a public "Solicita unirte" form; the admins of that club approve (with or without access) or reject
- **Activity log**: every change is recorded (who, what, to whom, club); club admins see only their club's log
- **CSV export** of what you're viewing, **CSV import** for admins (Spanish headers, `,` or `;`, skipped rows explained)
- **Búsqueda inteligente** (no AI, free): "alguien de la Politécnica que sepa de fintech" fills the club and skill filters;
  it only sets filters, so the server's role and privacy rules still apply (`web/smartsearch.mjs`, unit-tested)
- **Profiles**: bio, skills, LinkedIn, phone; email and phone are opt-in, admins see everything
- **Moderador** role: reviews its club's join requests and activity log, cannot change members or roles
- **Mi perfil** and **Próximos eventos** panels: the hook where other SEA modules plug in (see below)
- Every rule is enforced on the server; the page only hides buttons you can't use. The API is rate-limited.

**Giving access**: a member record can exist without a login. "Dar acceso" creates the Cognito login with the
record's role and club. With `DEMO_MODE=1` (default) no email is sent and the temporary password is shown on
screen; with `DEMO_MODE=0` Cognito emails it. Changing someone's role or club updates their login too.

## How it works

```mermaid
flowchart LR
  U[Browser<br/>web/index.html] -->|static site| H[AWS Amplify Hosting]
  U -->|1. email + password| C[Amazon Cognito<br/>groups = role<br/>custom:club = club]
  C -->|ID token| U
  U -->|2. request + token| G[API Gateway HTTP API<br/>JWT authorizer + rate limit]
  P[Public join form] -->|POST /join-requests, no login| G
  G --> L[AWS Lambda<br/>index.mjs + rules.mjs]
  L --> M[(DynamoDB<br/>members)]
  L --> R[(DynamoDB<br/>requests)]
  L --> A[(DynamoDB<br/>audit)]
  L -->|create / remove logins,<br/>sync role and club| C
```

## Foundation for the rest of SEA's platform

The hackathon splits SEA's platform into modules (public site, applications, shared calendar, fees,
inter-club communication). This module is designed to be the layer they share:

- **One login for every module.** Any module can put the same Cognito user pool behind its own API
  Gateway JWT authorizer (audience = this app client, or a new client in the same pool) and read the
  same claims: `email`, `cognito:groups` (`sea-admin` / `club-admin` / `member`) and `custom:club`.
- **One permission model.** `lambda/rules.mjs` has no AWS dependencies, so other modules can reuse
  `canManage`, `canAdminClub` and `visibleMember` as they are.
- **One member record per person**, keyed by `id` and unique by `email`, with `club` and `role`.
  Other modules store `memberId` or `email` and look the person up here (`GET /me`, `GET /members`).
- **Example link:** the "Próximos eventos" panel already filters events by the signed-in person's club.
  Today it reads `web/events.json` (sample data); the "Calendario compartido" module would replace
  that file with its own API, using the same token.
- **Join requests** are the natural entry point for the "Solicitudes" module.

## AWS services used

| Service | Why |
|---|---|
| Amazon Cognito | Sign-in; groups `sea-admin`, `club-admin`, `member`; custom attribute `club` |
| Amazon API Gateway (HTTP API + JWT authorizer) | Only signed-in requests reach the code |
| AWS Lambda (Node.js 22, arm64) | Permission rules and data access |
| Amazon DynamoDB (on-demand) | Three tables: members, join requests, activity log |
| AWS Amplify Hosting | Public https website |
| AWS IAM | One role: the Lambda may only use its 3 tables, its logs and its own user pool |
| Amazon CloudWatch Logs | Lambda logs |

Region: eu-north-1 (Stockholm). Cost for a demo: $0 (free tier).

## Infrastructure

`deploy.sh` creates everything with the AWS CLI in about 2 minutes and records each resource in
`state.env`; `teardown.sh` deletes everything by name and verifies nothing is left. Both were run
end to end several times. A CloudFormation or CDK template would be the next step for a production
version; the scripts were chosen so a beginner can read each step.

## Deploy, test, delete

```bash
P=sea ./deploy.sh        # create everything (about 2 minutes), prints the link
./test.sh                # ~60 end-to-end checks of every role and rule, against AWS
node --test tests/*.test.mjs   # offline unit tests: permission rules and smart search (no AWS needed)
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
| `POST /members/import` | sea-admin, club-admin (rows go to own club) |
| `POST /join-requests` | **public**, no login (honeypot field against bots) |
| `GET /public/clubs` | **public**: clubs for the join form |
| `GET /join-requests` | admins of that club |
| `POST /join-requests/{id}/approve` · `/reject` | admins of that club; approve can give access too |
| `GET /audit` | sea-admin (all), club-admin (own club) |

## Files

- `deploy.sh`, `teardown.sh`, `test.sh`
- `lambda/index.mjs`: API routes; `lambda/rules.mjs`: permission rules (pure functions)
- `tests/rules.test.mjs`: unit tests for the rules
- `web/events.json`: sample events for the "Próximos eventos" panel
- `screenshots/`: what the app looks like (made-up data)
- `web/index.html`: the whole front end, no libraries (`web/config.js` is written by deploy.sh, public IDs only)
- `EVENT-CHECKLIST.md`: plan and prompts for the hackathon
