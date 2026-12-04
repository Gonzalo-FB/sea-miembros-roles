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
Directorio de miembros con roles para la SEA: la capa base sobre la que se conectan el resto de módulos de la plataforma.
- Cuatro roles con permisos comprobados en el servidor: Admin SEA (los 7 clubs), Admin de club (solo su club), Moderador (revisa las solicitudes de alta y la actividad de su club) y Miembro (consulta).
- Login con Cognito (grupos = rol, atributo club): dar y quitar acceso desde la ficha, contraseña nueva en el primer acceso, y los cambios de rol se aplican al login.
- Perfiles con avatar de iniciales, bio, habilidades y LinkedIn; email y teléfono solo si la persona quiere (los admins lo ven todo).
- Solicitudes de alta públicas que aprueba el club, registro de actividad, importación y exportación CSV, gráfico de miembros por universidad y búsqueda inteligente en español ("alguien de la Politécnica que sepa de fintech") que rellena los filtros sin saltarse la privacidad.
- Calendario por club (vista mensual): admins y moderadores añaden y borran eventos de su club; cada evento se puede añadir a Google Calendar o descargar como .ics.
- Panel de cuotas (módulo 5): importe, fecha límite y estado (pagado, pendiente, vencido) por miembro, totales y % cobrado, exportación CSV. El miembro paga su cuota con un checkout simulado (tarjeta o Bizum, modo demo, sin datos de tarjeta) y recibe un recibo; el pago se guarda en DynamoDB y en el registro de actividad, y el admin del club lo ve al instante.
- Página pública de la SEA (clubs, próximos eventos, cómo unirse) y página de Solicitudes conectada al flujo de altas, con menú de navegación.
- Pensado como capa base: un solo login y un modelo de permisos reutilizable (rules.mjs) para eventos, solicitudes o cuotas; el panel "Próximos eventos" muestra cómo se enchufaría el calendario.
- 100 % serverless en eu-north-1 dentro de la capa gratuita, desplegado con un script de AWS CLI en ~2 minutos, con 24 tests unitarios y ~100 pruebas de extremo a extremo.
```

## 1-minute demo (who clicks what)

1. Public page (click the SEA logo): clubs with each university's official logo, upcoming events, "Solicita unirte". Then menu → Directorio de miembros.
2. Log in as **Admin SEA**: show the "Miembros por universidad" chart, click UPM to filter. Type in ✦ search:
   "alguien de la Politécnica que sepa de hardware" and show that it fills the filters.
3. Click a name to open a profile: "El email solo aparece si la persona lo comparte."
4. Log in as **Admin de club UC3M**, open **Solicitudes**, click **Aprobar y dar acceso** on Laura, then **Probar ahora**:
   she logs in and chooses her password.
5. As the moderator, add an event in the calendar and click "Google" to show it opens pre-filled in Google Calendar.
6. Cuotas (preview https://cuotas.d182bmt62o12et.amplifyapp.com/cuotas.html): as a member, click "Pagar cuota" → Pagar → show the receipt. Then as Admin de club: the fee is "Pagado", "Ver recibo", and the line in "Actividad de pagos".
7. Close: "Es la capa base: el resto de módulos usan el mismo login y los mismos roles."
