# SEA · Web pública (módulo 1)

Landing page estática de la SEA: hero, sobre la SEA, clubs, universidades, próximos eventos (en directo desde la API del calendario), eventos pasados con fuente, cómo unirse y pie.

- **Editar textos, enlaces, clubs y eventos:** solo `content.js`.
- **Sin backend propio:** lee los próximos eventos de la API pública del módulo de miembros (API Gateway + Lambda + DynamoDB).
- **Hosting:** AWS Amplify Hosting (despliegue manual de un zip), región eu-north-1.
- HTML, CSS y JS sin frameworks; animaciones respetan `prefers-reduced-motion`.

Probar en local: `python3 -m http.server 8765` y abrir http://127.0.0.1:8765/
