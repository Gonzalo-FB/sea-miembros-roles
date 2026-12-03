# Entrega (texts to paste into the hackathon form)

Form: https://db1470yzxtmai.cloudfront.net/app/ → "Entrega del proyecto". One person submits for the team
(you must be in a team first). You can edit it until the deadline (2 hours after the countdown starts).

| Field | What to put |
|---|---|
| Repositorio (obligatorio) | The GitHub link (must be **public** or the judges can't open it) |
| Demo desplegada | The `https://main.<id>.amplifyapp.com` link that `deploy.sh` prints |
| Vídeo (opcional) | Skip unless there is spare time |
| Presentación (opcional) | Skip |
| Módulo del reto | **Base de datos de miembros con roles** |
| Servicios de AWS usados | see below |
| Qué habéis hecho | see below |

## Servicios de AWS usados

```
Amazon Cognito, Amazon API Gateway (HTTP API + JWT authorizer), AWS Lambda (Node.js 22, arm64), Amazon DynamoDB, AWS Amplify Hosting, AWS IAM, Amazon CloudWatch Logs
```

## Qué habéis hecho

```
Directorio de miembros con roles para la SEA: la base sobre la que se conectan el resto de módulos de la plataforma.
- Tres roles con permisos comprobados en el servidor: Admin SEA (gestiona los 7 clubs), Admin de club (solo su club) y Miembro (consulta; solo ve los emails de su club).
- Login con Cognito (grupos = rol, atributo club), alta de acceso desde la ficha del miembro y cambio de contraseña en el primer acceso.
- Solicitudes de alta públicas que aprueba o rechaza el admin de cada club, registro de actividad, importación y exportación CSV, filtros por club y rol, búsqueda y diseño adaptado a móvil.
- Pensado como capa base: un solo login y un modelo de permisos reutilizable (rules.mjs) para eventos, solicitudes o cuotas; el panel "Próximos eventos" muestra cómo se enchufaría el calendario.
- 100 % serverless en eu-north-1 dentro de la capa gratuita, desplegado con un script de AWS CLI, con tests unitarios de permisos y ~60 pruebas de extremo a extremo.
```

## 1-minute demo (who clicks what)

1. Open the link, log in as **Admin SEA**: "Ve los 7 clubs, puede editar a cualquiera."
2. Log out, log in as **Admin de club UC3M**: "Solo puede tocar su club; el resto es de solo lectura." Open **Solicitudes**, approve Laura with access, show the temporary password.
3. Log in as **Miembro**: "Solo consulta, y no ve los emails de otros clubs." Show the phone view if there is time.
4. Close with: "Es la capa base: el resto de módulos usan el mismo login y los mismos roles."
