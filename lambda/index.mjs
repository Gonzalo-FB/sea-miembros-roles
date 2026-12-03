// SEA member database API.
// API Gateway checks the Cognito login token before calling this, so every request here
// comes from a signed-in user. Login roles are Cognito groups:
//   sea-admin   manages everyone, in every club
//   club-admin  manages the members of their own club (custom:club in the token), not SEA admins
//   member      can view the directory (emails of other clubs are hidden)
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand, GetCommand, PutCommand, DeleteCommand } from "@aws-sdk/lib-dynamodb";
import {
  CognitoIdentityProviderClient, AdminCreateUserCommand, AdminAddUserToGroupCommand,
  AdminRemoveUserFromGroupCommand, AdminUpdateUserAttributesCommand, AdminDeleteUserCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { randomUUID, randomInt } from "node:crypto";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const idp = new CognitoIdentityProviderClient({});
const TABLE = process.env.TABLE_NAME;
const POOL_ID = process.env.USER_POOL_ID;
const DEMO_MODE = process.env.DEMO_MODE === "1"; // no invitation emails: temporary password is returned instead
const CLUBS = (process.env.CLUBS || "UC3M,UPM,ICADE,UCJC,UCM,UE,CUNEF").split(",");
const ROLES = ["member", "club-admin", "sea-admin"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const reply = (statusCode, body) => ({
  statusCode, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});
const parse = (event) => { try { return JSON.parse(event.body || "{}"); } catch { return null; } };

// Who is calling, from the token.
function caller(event) {
  const c = event.requestContext?.authorizer?.jwt?.claims || {};
  const raw = c["cognito:groups"];
  const groups = !raw ? [] : Array.isArray(raw) ? raw : String(raw).replace(/^\[|\]$/g, "").split(/[ ,]+/).filter(Boolean);
  const role = groups.includes("sea-admin") ? "sea-admin" : groups.includes("club-admin") ? "club-admin" : groups.includes("member") ? "member" : null;
  return { email: String(c.email || "").toLowerCase(), club: c["custom:club"] || null, role };
}

// May this user change this member record?
function canManage(me, item) {
  if (me.role === "sea-admin") return true;
  if (me.role === "club-admin") return item.club === me.club && item.role !== "sea-admin";
  return false;
}

// Clean the fields sent by the page. Club admins can only work inside their club, never create SEA admins.
function clean(body, me) {
  const v = {
    name: String(body.name ?? "").trim().slice(0, 100),
    email: String(body.email ?? "").trim().toLowerCase().slice(0, 120),
    club: String(body.club ?? "").trim(),
    position: String(body.position ?? "").trim().slice(0, 80),
    role: ROLES.includes(body.role) ? body.role : "member",
  };
  if (!v.name) return { error: "El nombre es obligatorio" };
  if (!EMAIL_RE.test(v.email)) return { error: "El email no es válido" };
  if (me.role === "club-admin") {
    v.club = me.club;
    if (v.role === "sea-admin") return { error: "Solo un admin SEA puede nombrar admins SEA" };
  }
  if (!CLUBS.includes(v.club)) return { error: "Elige un club de la lista" };
  return { values: v };
}

async function allMembers() {
  const items = [];
  let ExclusiveStartKey;
  do {
    const out = await db.send(new ScanCommand({ TableName: TABLE, ExclusiveStartKey }));
    items.push(...(out.Items || []));
    ExclusiveStartKey = out.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

async function emailTaken(email, exceptId) {
  return (await allMembers()).some((m) => m.email === email && m.id !== exceptId);
}

// Keep the Cognito login (group + club) in line with the member record.
async function syncLogin(item, oldRole) {
  if (oldRole && oldRole !== item.role) {
    await idp.send(new AdminRemoveUserFromGroupCommand({ UserPoolId: POOL_ID, Username: item.email, GroupName: oldRole }));
  }
  await idp.send(new AdminAddUserToGroupCommand({ UserPoolId: POOL_ID, Username: item.email, GroupName: item.role }));
  await idp.send(new AdminUpdateUserAttributesCommand({
    UserPoolId: POOL_ID, Username: item.email, UserAttributes: [{ Name: "custom:club", Value: item.club }],
  }));
}

function tempPassword() {
  const pick = (s) => s[randomInt(s.length)];
  let p = pick("ABCDEFGHJKLMNPQRSTUVWXYZ") + pick("abcdefghijkmnopqrstuvwxyz") + pick("23456789");
  while (p.length < 12) p += pick("ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789");
  return p;
}

export const handler = async (event) => {
  const me = caller(event);
  if (!me.role) return reply(403, { error: "Tu usuario no tiene ningún rol" });
  const id = event.pathParameters?.id;
  const stamp = () => new Date().toISOString();

  try {
    switch (event.routeKey) {
      case "GET /me":
        return reply(200, { ...me, clubs: CLUBS, roles: ROLES, demoMode: DEMO_MODE });

      case "GET /members": {
        let items = await allMembers();
        if (me.role === "member") {
          // Members see the directory, but only the emails of their own club.
          items = items.map((m) => (m.club === me.club || m.email === me.email ? m : { ...m, email: "" }));
        }
        items.sort((a, b) => a.club.localeCompare(b.club) || a.name.localeCompare(b.name, "es"));
        return reply(200, items);
      }

      case "POST /members": {
        if (me.role === "member") return reply(403, { error: "No tienes permiso para añadir miembros" });
        const body = parse(event);
        if (!body) return reply(400, { error: "Petición no válida" });
        const { values, error } = clean(body, me);
        if (error) return reply(400, { error });
        if (await emailTaken(values.email)) return reply(409, { error: "Ya existe un miembro con ese email" });
        const item = { id: randomUUID(), ...values, hasAccess: false, createdAt: stamp(), createdBy: me.email };
        await db.send(new PutCommand({ TableName: TABLE, Item: item }));
        return reply(201, item);
      }

      case "PUT /members/{id}": {
        const old = (await db.send(new GetCommand({ TableName: TABLE, Key: { id } }))).Item;
        if (!old) return reply(404, { error: "Miembro no encontrado" });
        if (!canManage(me, old)) return reply(403, { error: "No tienes permiso para editar a este miembro" });
        const body = parse(event);
        if (!body) return reply(400, { error: "Petición no válida" });
        const { values, error } = clean(body, me);
        if (error) return reply(400, { error });
        if (old.hasAccess && values.email !== old.email) return reply(400, { error: "No se puede cambiar el email de alguien con acceso. Quítale el acceso primero." });
        if (old.email === me.email && values.role !== old.role) return reply(400, { error: "No puedes cambiar tu propio rol" });
        if (values.email !== old.email && await emailTaken(values.email, id)) return reply(409, { error: "Ya existe un miembro con ese email" });
        const item = { ...old, ...values, updatedAt: stamp(), updatedBy: me.email };
        if (old.hasAccess) await syncLogin(item, old.role);
        await db.send(new PutCommand({ TableName: TABLE, Item: item }));
        return reply(200, item);
      }

      case "DELETE /members/{id}": {
        const old = (await db.send(new GetCommand({ TableName: TABLE, Key: { id } }))).Item;
        if (!old) return reply(404, { error: "Miembro no encontrado" });
        if (!canManage(me, old)) return reply(403, { error: "No tienes permiso para eliminar a este miembro" });
        if (old.email === me.email) return reply(400, { error: "No puedes eliminarte a ti mismo" });
        if (old.hasAccess) await idp.send(new AdminDeleteUserCommand({ UserPoolId: POOL_ID, Username: old.email })).catch(() => {});
        await db.send(new DeleteCommand({ TableName: TABLE, Key: { id } }));
        return reply(200, { deleted: id });
      }

      case "POST /members/{id}/access": {
        const item = (await db.send(new GetCommand({ TableName: TABLE, Key: { id } }))).Item;
        if (!item) return reply(404, { error: "Miembro no encontrado" });
        if (!canManage(me, item)) return reply(403, { error: "No tienes permiso para dar acceso a este miembro" });
        if (item.hasAccess) return reply(409, { error: "Este miembro ya tiene acceso" });
        const password = DEMO_MODE ? tempPassword() : undefined;
        await idp.send(new AdminCreateUserCommand({
          UserPoolId: POOL_ID, Username: item.email,
          UserAttributes: [
            { Name: "email", Value: item.email }, { Name: "email_verified", Value: "true" },
            { Name: "custom:club", Value: item.club },
          ],
          ...(DEMO_MODE ? { MessageAction: "SUPPRESS", TemporaryPassword: password } : { DesiredDeliveryMediums: ["EMAIL"] }),
        }));
        await idp.send(new AdminAddUserToGroupCommand({ UserPoolId: POOL_ID, Username: item.email, GroupName: item.role }));
        const updated = { ...item, hasAccess: true, accessGivenAt: stamp(), accessGivenBy: me.email };
        await db.send(new PutCommand({ TableName: TABLE, Item: updated }));
        return reply(200, { ...updated, ...(password ? { temporaryPassword: password } : {}) });
      }

      case "DELETE /members/{id}/access": {
        const item = (await db.send(new GetCommand({ TableName: TABLE, Key: { id } }))).Item;
        if (!item) return reply(404, { error: "Miembro no encontrado" });
        if (!canManage(me, item)) return reply(403, { error: "No tienes permiso para quitar el acceso a este miembro" });
        if (item.email === me.email) return reply(400, { error: "No puedes quitarte el acceso a ti mismo" });
        await idp.send(new AdminDeleteUserCommand({ UserPoolId: POOL_ID, Username: item.email })).catch(() => {});
        const updated = { ...item, hasAccess: false, updatedAt: stamp(), updatedBy: me.email };
        await db.send(new PutCommand({ TableName: TABLE, Item: updated }));
        return reply(200, updated);
      }

      default:
        return reply(404, { error: "Ruta no encontrada" });
    }
  } catch (err) {
    console.error(err);
    if (err.name === "UsernameExistsException") return reply(409, { error: "Ya existe un usuario con ese email" });
    return reply(500, { error: "Error del servidor" });
  }
};
