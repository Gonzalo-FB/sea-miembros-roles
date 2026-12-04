// SEA member database API (Lambda behind an API Gateway HTTP API).
// Signed-in routes are protected by a Cognito JWT authorizer; POST /join-requests is public.
// Roles are Cognito groups (sea-admin, club-admin, member) and the club is custom:club.
// The rules themselves live in rules.mjs (pure functions, unit-tested offline).
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand, GetCommand, PutCommand, DeleteCommand } from "@aws-sdk/lib-dynamodb";
import {
  CognitoIdentityProviderClient, AdminCreateUserCommand, AdminAddUserToGroupCommand,
  AdminRemoveUserFromGroupCommand, AdminUpdateUserAttributesCommand, AdminDeleteUserCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { randomUUID, randomInt } from "node:crypto";
import {
  ROLES, DEFAULT_CLUBS, callerFromClaims, canManage, canReviewClub, visibleMember,
  cleanMember, cleanJoinRequest, cleanProfile, editProblem, normaliseRole, parseCsv,
  visibleEvent, canManageEvents, cleanEvent,
} from "./rules.mjs";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const idp = new CognitoIdentityProviderClient({});
const TABLE = process.env.TABLE_NAME;
const REQUESTS = process.env.REQUESTS_TABLE;
const AUDIT = process.env.AUDIT_TABLE;
const EVENTS = process.env.EVENTS_TABLE;
const POOL_ID = process.env.USER_POOL_ID;
const DEMO_MODE = process.env.DEMO_MODE === "1"; // no invitation emails: temporary password is returned instead
const CLUBS = process.env.CLUBS ? process.env.CLUBS.split(",") : DEFAULT_CLUBS;

const reply = (statusCode, body) => ({ statusCode, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const parse = (event) => { try { return JSON.parse(event.body || "{}"); } catch { return null; } };
const stamp = () => new Date().toISOString();

async function scanAll(TableName) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const out = await db.send(new ScanCommand({ TableName, ExclusiveStartKey }));
    items.push(...(out.Items || []));
    ExclusiveStartKey = out.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}
const getItem = async (TableName, id) => (await db.send(new GetCommand({ TableName, Key: { id } }))).Item;
const put = (TableName, Item) => db.send(new PutCommand({ TableName, Item }));

// Activity log: who did what, to whom, in which club. Never blocks the main action.
async function audit(me, action, target, details = {}) {
  try {
    await put(AUDIT, {
      id: `${stamp()}#${randomUUID().slice(0, 8)}`, at: stamp(), actor: me.email || "público", actorRole: me.role || "público",
      action, targetName: target?.name || "", targetEmail: target?.email || "", club: target?.club || "", details,
    });
  } catch (e) { console.error("audit failed", e); }
}

async function emailTaken(email, exceptId) {
  return (await scanAll(TABLE)).some((m) => m.email === email && m.id !== exceptId);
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

async function giveAccess(me, item) {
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
  await put(TABLE, updated);
  await audit(me, "access.grant", updated);
  return { ...updated, ...(password ? { temporaryPassword: password } : {}) };
}

export const handler = async (event) => {
  const route = event.routeKey;
  const id = event.pathParameters?.id;

  try {
    // ---------- Public: ask to join a club ----------
    if (route === "POST /join-requests") {
      const { values, error } = cleanJoinRequest(parse(event) || {}, CLUBS);
      if (error === "spam") return reply(201, { ok: true });
      if (error) return reply(400, { error });
      const open = (await scanAll(REQUESTS)).some((r) => r.email === values.email && r.status === "pending");
      if (open || await emailTaken(values.email)) return reply(201, { ok: true }); // don't reveal who is a member
      const reqItem = { id: randomUUID(), ...values, status: "pending", createdAt: stamp() };
      await put(REQUESTS, reqItem);
      await audit({}, "request.create", reqItem);
      return reply(201, { ok: true });
    }
    if (route === "GET /public/clubs") return reply(200, { clubs: CLUBS });
    if (route === "GET /public/events") {
      // Public website: upcoming events of every club, only the fields meant to be public.
      const today = new Date().toISOString().slice(0, 10);
      const items = (await scanAll(EVENTS)).filter((e) => e.date >= today)
        .sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || ""))).slice(0, 30)
        .map(({ id, title, date, time, place, club }) => ({ id, title, date, time, place, club }));
      return reply(200, items);
    }

    const me = callerFromClaims(event.requestContext?.authorizer?.jwt?.claims);
    if (!me.role) return reply(403, { error: "Tu usuario no tiene ningún rol" });

    switch (route) {
      case "GET /me": {
        const record = (await scanAll(TABLE)).find((m) => m.email === me.email) || null;
        const profile = record ? { bio: record.bio || "", skills: record.skills || [], linkedin: record.linkedin || "",
          phone: record.phone || "", showEmail: !!record.showEmail, showPhone: !!record.showPhone } : null;
        return reply(200, { ...me, name: record?.name || "", position: record?.position || "", memberId: record?.id || null,
          profile, clubs: CLUBS, roles: ROLES, demoMode: DEMO_MODE });
      }

      case "GET /members": {
        const items = (await scanAll(TABLE)).map((m) => visibleMember(me, m));
        items.sort((a, b) => a.club.localeCompare(b.club) || a.name.localeCompare(b.name, "es"));
        return reply(200, items);
      }

      case "POST /members": {
        if (me.role !== "sea-admin" && me.role !== "club-admin") return reply(403, { error: "No tienes permiso para añadir miembros" });
        const body = parse(event);
        if (!body) return reply(400, { error: "Petición no válida" });
        const { values, error } = cleanMember(body, me, CLUBS);
        if (error) return reply(400, { error });
        if (await emailTaken(values.email)) return reply(409, { error: "Ya existe un miembro con ese email" });
        const item = { id: randomUUID(), ...values, hasAccess: false, createdAt: stamp(), createdBy: me.email };
        await put(TABLE, item);
        await audit(me, "member.create", item);
        return reply(201, item);
      }

      case "POST /members/import": {
        if (me.role !== "sea-admin" && me.role !== "club-admin") return reply(403, { error: "No tienes permiso para importar miembros" });
        const body = parse(event);
        const rows = (typeof body?.csv === "string" ? parseCsv(body.csv) : Array.isArray(body?.rows) ? body.rows : null)?.slice(0, 500);
        if (!rows?.length) return reply(400, { error: "El CSV está vacío o no tiene cabecera (nombre, email, club, cargo, rol)" });
        const existing = new Set((await scanAll(TABLE)).map((m) => m.email));
        const result = { added: 0, skipped: [] };
        for (const [i, row] of rows.entries()) {
          const { values, error } = cleanMember({ ...row, role: normaliseRole(row.role) }, me, CLUBS);
          if (error) { result.skipped.push({ row: i + 2, reason: error }); continue; }
          if (existing.has(values.email)) { result.skipped.push({ row: i + 2, reason: "Email ya existe" }); continue; }
          existing.add(values.email);
          await put(TABLE, { id: randomUUID(), ...values, hasAccess: false, createdAt: stamp(), createdBy: me.email });
          result.added++;
        }
        await audit(me, "member.import", { club: me.role === "club-admin" ? me.club : "" }, { added: result.added, skipped: result.skipped.length });
        return reply(200, result);
      }

      // ---------- Profiles: the person themself, or an admin who manages them ----------
      case "PUT /me/profile":
      case "PUT /members/{id}/profile": {
        const body = parse(event);
        if (!body) return reply(400, { error: "Petición no válida" });
        const old = route === "PUT /me/profile"
          ? (await scanAll(TABLE)).find((m) => m.email === me.email)
          : await getItem(TABLE, id);
        if (!old) return reply(404, { error: "Miembro no encontrado" });
        if (route !== "PUT /me/profile" && !canManage(me, old)) return reply(403, { error: "No tienes permiso para editar este perfil" });
        const { values, error } = cleanProfile(body);
        if (error) return reply(400, { error });
        const item = { ...old, ...values, updatedAt: stamp(), updatedBy: me.email };
        await put(TABLE, item);
        await audit(me, "profile.update", item);
        return reply(200, item);
      }

      case "PUT /members/{id}": {
        const old = await getItem(TABLE, id);
        if (!old) return reply(404, { error: "Miembro no encontrado" });
        if (!canManage(me, old)) return reply(403, { error: "No tienes permiso para editar a este miembro" });
        const body = parse(event);
        if (!body) return reply(400, { error: "Petición no válida" });
        const { values, error } = cleanMember(body, me, CLUBS);
        if (error) return reply(400, { error });
        const problem = editProblem(me, old, values);
        if (problem) return reply(400, { error: problem });
        if (values.email !== old.email && await emailTaken(values.email, id)) return reply(409, { error: "Ya existe un miembro con ese email" });
        const item = { ...old, ...values, updatedAt: stamp(), updatedBy: me.email };
        if (old.hasAccess) await syncLogin(item, old.role);
        await put(TABLE, item);
        const changed = Object.keys(values).filter((k) => values[k] !== old[k]);
        await audit(me, "member.update", item, { changed, ...(changed.includes("role") ? { from: old.role, to: item.role } : {}) });
        return reply(200, item);
      }

      case "DELETE /members/{id}": {
        const old = await getItem(TABLE, id);
        if (!old) return reply(404, { error: "Miembro no encontrado" });
        if (!canManage(me, old)) return reply(403, { error: "No tienes permiso para eliminar a este miembro" });
        if (old.email === me.email) return reply(400, { error: "No puedes eliminarte a ti mismo" });
        if (old.hasAccess) await idp.send(new AdminDeleteUserCommand({ UserPoolId: POOL_ID, Username: old.email })).catch(() => {});
        await db.send(new DeleteCommand({ TableName: TABLE, Key: { id } }));
        await audit(me, "member.delete", old);
        return reply(200, { deleted: id });
      }

      case "POST /members/{id}/access": {
        const item = await getItem(TABLE, id);
        if (!item) return reply(404, { error: "Miembro no encontrado" });
        if (!canManage(me, item)) return reply(403, { error: "No tienes permiso para dar acceso a este miembro" });
        if (item.hasAccess) return reply(409, { error: "Este miembro ya tiene acceso" });
        return reply(200, await giveAccess(me, item));
      }

      case "DELETE /members/{id}/access": {
        const item = await getItem(TABLE, id);
        if (!item) return reply(404, { error: "Miembro no encontrado" });
        if (!canManage(me, item)) return reply(403, { error: "No tienes permiso para quitar el acceso a este miembro" });
        if (item.email === me.email) return reply(400, { error: "No puedes quitarte el acceso a ti mismo" });
        await idp.send(new AdminDeleteUserCommand({ UserPoolId: POOL_ID, Username: item.email })).catch(() => {});
        const updated = { ...item, hasAccess: false, updatedAt: stamp(), updatedBy: me.email };
        await put(TABLE, updated);
        await audit(me, "access.revoke", updated);
        return reply(200, updated);
      }

      // ---------- Join requests (admins of that club) ----------
      case "GET /join-requests": {
        if (me.role === "member") return reply(403, { error: "No tienes permiso para ver solicitudes" });
        const items = (await scanAll(REQUESTS)).filter((r) => r.status === "pending" && canReviewClub(me, r.club));
        items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        return reply(200, items);
      }

      case "POST /join-requests/{id}/approve":
      case "POST /join-requests/{id}/reject": {
        const r = await getItem(REQUESTS, id);
        if (!r || r.status !== "pending") return reply(404, { error: "Solicitud no encontrada o ya resuelta" });
        if (!canReviewClub(me, r.club)) return reply(403, { error: "No tienes permiso sobre las solicitudes de este club" });
        const approve = route.endsWith("approve");
        if (approve && await emailTaken(r.email)) return reply(409, { error: "Ya existe un miembro con ese email. Rechaza la solicitud." });
        await put(REQUESTS, { ...r, status: approve ? "approved" : "rejected", decidedAt: stamp(), decidedBy: me.email });
        if (!approve) { await audit(me, "request.reject", r); return reply(200, { status: "rejected" }); }
        const item = { id: randomUUID(), name: r.name, email: r.email, club: r.club, position: "", role: "member",
          hasAccess: false, createdAt: stamp(), createdBy: me.email, fromRequest: r.id };
        await put(TABLE, item);
        await audit(me, "request.approve", item);
        const body = parse(event) || {};
        const result = body.giveAccess ? await giveAccess(me, item) : item;
        return reply(200, { status: "approved", member: result });
      }

      // ---------- Club calendar ----------
      case "GET /events": {
        const items = (await scanAll(EVENTS)).filter((e) => visibleEvent(me, e));
        items.sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
        return reply(200, items.map((e) => ({ ...e, canDelete: canManageEvents(me, e.club) })));
      }
      case "POST /events": {
        const body = parse(event);
        if (!body) return reply(400, { error: "Petición no válida" });
        if (!["sea-admin", "club-admin", "moderator"].includes(me.role)) return reply(403, { error: "No tienes permiso para crear eventos" });
        const { values, error } = cleanEvent(body, me, CLUBS);
        if (error) return reply(400, { error });
        const item = { id: randomUUID(), ...values, createdAt: stamp(), createdBy: me.email };
        await put(EVENTS, item);
        await audit(me, "event.create", { name: item.title, club: item.club }, { date: item.date });
        return reply(201, { ...item, canDelete: true });
      }
      case "DELETE /events/{id}": {
        const ev = await getItem(EVENTS, id);
        if (!ev) return reply(404, { error: "Evento no encontrado" });
        if (!canManageEvents(me, ev.club)) return reply(403, { error: "No puedes borrar eventos de este club" });
        await db.send(new DeleteCommand({ TableName: EVENTS, Key: { id } }));
        await audit(me, "event.delete", { name: ev.title, club: ev.club }, { date: ev.date });
        return reply(200, { deleted: id });
      }

      // ---------- Fees (module 5): demo payments, no real money or card data ----------
      case "POST /members/{id}/fee": {
        const m = await getItem(TABLE, id);
        if (!m) return reply(404, { error: "Miembro no encontrado" });
        const body = parse(event) || {};
        const self = m.email === me.email, admin = canManage(me, m);
        const fee = { amount: 20, due: "2026-12-31", ...(m.fee || {}) };
        let action;
        if (body.action === "pay") {
          if (!self && !admin) return reply(403, { error: "No puedes pagar esta cuota" });
          if (fee.paidAt) return reply(409, { error: "Esta cuota ya está pagada" });
          const method = self ? (body.method === "Bizum (demo)" ? "Bizum (demo)" : "Tarjeta (demo)") : "Marcado por admin";
          Object.assign(fee, { paidAt: stamp(), method, paidBy: me.email,
            receiptId: `SEA-${new Date().getFullYear()}-${randomUUID().slice(0, 6).toUpperCase()}` });
          action = "fee.pay";
        } else if (body.action === "undo" || body.action === "set") {
          if (!admin) return reply(403, { error: "Solo un admin puede cambiar cuotas" });
          if (body.action === "undo") { for (const k of ["paidAt", "method", "paidBy", "receiptId"]) delete fee[k]; action = "fee.undo"; }
          else {
            if (body.amount !== undefined) fee.amount = Math.max(0, Math.min(10000, Number(body.amount) || 0));
            if (body.due !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(body.due)) fee.due = body.due;
            action = "fee.update";
          }
        } else return reply(400, { error: "Acción no válida" });
        const item = { ...m, fee };
        await put(TABLE, item);
        await audit(me, action, item, { amount: fee.amount, method: fee.method || "", receiptId: fee.receiptId || "", due: fee.due });
        return reply(200, item);
      }

      // ---------- Activity log ----------
      case "GET /audit": {
        if (me.role === "member") return reply(403, { error: "No tienes permiso para ver la actividad" });
        let items = await scanAll(AUDIT);
        if (me.role !== "sea-admin") items = items.filter((a) => a.club === me.club);
        items.sort((a, b) => b.at.localeCompare(a.at));
        return reply(200, items.slice(0, 200));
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
