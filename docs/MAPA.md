# Mapa: qué hay en git y qué hay desplegado

Foto tomada el 4 dic 2026 a las 19:15 (Madrid). Todo en la cuenta AWS del hackathon, región eu-north-1.
Objetivo: que la rama `main` de este repo contenga exactamente lo que está desplegado.

## Código (en el Mac)

| Módulo | Carpeta | Rama con lo último | Notas |
|---|---|---|---|
| 3 · Miembros con roles | `~/hackathon/sea-miembros-roles` (y copia en `~/hackathon-practice`) | `main` (e37c74f, cuotas ya juntado) | subido a GitHub |
| 5 · Panel de cuotas + pagos demo | igual que el 3 | ya en `main` | `web/cuotas.html` + ruta `POST /members/{id}/fee` en la Lambda de miembros |
| 6 · Avisos entre clubs | `~/hackathon/avisos` | `main` (7270691) | repo git propio, sin GitHub |
| 1 · Web pública (landing) | `~/hackathon/landing` | `pulido` / `editorial` / `organico` | rediseño en curso; repo git propio, sin GitHub |

## Desplegado en AWS

| Pieza | Recurso | Enlace / id | Coincide con |
|---|---|---|---|
| Landing | Amplify `sea-web-publica` | https://main.d2c82kxv92n57l.amplifyapp.com | una versión intermedia (no coincide con ninguna punta de rama): se redesplegará la final |
| Web de miembros (sin cuotas) | Amplify `practice-members-web`, rama `main` | https://main.d182bmt62o12et.amplifyapp.com | `main` de esta mañana (af0ff65): falta redesplegar con cuotas |
| Web de miembros + cuotas | Amplify `practice-members-web`, rama `cuotas` | https://cuotas.d182bmt62o12et.amplifyapp.com | rama `cuotas` |
| API de miembros | Lambda `practice-members-api` + HTTP API `in71870rnf` (21 rutas, incluida `POST /members/{id}/fee`) | | rama `cuotas` (actualizada 19:11) |
| Avisos web | Amplify `sea-avisos-preview` | https://main.d21t1p7o2f0jda.amplifyapp.com | `~/hackathon/avisos` |
| API de avisos | Lambda `sea-avisos-api` + HTTP API `qson876pal` (GET/POST /avisos, DELETE /avisos/{id}) | | `~/hackathon/avisos/lambda.zip` (hash idéntico) |
| Login | Cognito `practice-members-pool` | compartido por miembros, cuotas y avisos | |
| Datos | DynamoDB `practice-members`, `practice-requests`, `practice-audit`, `practice-events`, `sea-avisos` | | |

## Cuidado al juntar en `main`

- Solo hay **una** Lambda de miembros, ya con la ruta de pagos. `main` ya incluye cuotas, así que desplegar desde `main` la mantiene.
- El enlace `main.d182…` todavía enseña la web sin cuotas; tras juntar, redesplegar la web en la rama `main` de Amplify.
- La landing y avisos irán como carpetas `landing/` y `avisos/` de este repo.
