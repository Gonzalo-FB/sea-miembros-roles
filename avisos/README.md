# SEA · Avisos entre clubs (módulo 6)

Tablón de avisos: los admins de club publican para su club o para todos; los miembros leen y filtran.
Mismo login (Cognito) que el directorio de miembros. API Gateway HTTP API con autorizador JWT + Lambda + DynamoDB (sea-avisos). Web estática en Amplify Hosting.

- `lambda/index.mjs`: reglas y API (GET/POST /avisos, DELETE /avisos/{id})
- `web/index.html`: tablón
- `aws-resources.txt`: recursos creados (para borrarlos)
