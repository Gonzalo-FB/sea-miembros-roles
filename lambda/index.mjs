// Módulo 6 · Comunicación entre clubs: tablón de avisos.
// Login = the same Cognito users as the members app. API Gateway checks the token (JWT authorizer).
// Roles: sea-admin posts to any club or to all; club-admin posts to their own club or to all; everyone reads.
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand, PutCommand, DeleteCommand, GetCommand } from "@aws-sdk/lib-dynamodb";
import { randomUUID } from "node:crypto";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE = process.env.TABLE_NAME;
const CLUBS = (process.env.CLUBS || "UC3M,UPM,ICADE,UCJC,UCM,UE,CUNEF").split(",");
const CATEGORIES = ["General", "Evento", "Colaboración", "Urgente"];

export function caller(c = {}) {
  const raw = c["cognito:groups"];
  const groups = !raw ? [] : Array.isArray(raw) ? raw : String(raw).replace(/^\[|\]$/g, "").split(/[ ,]+/).filter(Boolean);
  const role = ["sea-admin", "club-admin", "moderator", "member"].find((r) => groups.includes(r)) || null;
  return { email: String(c.email || "").toLowerCase(), club: c["custom:club"] || null, role };
}
export const canPostTo = (me, to) =>
  me.role === "sea-admin" ? (to === "ALL" || CLUBS.includes(to)) : me.role === "club-admin" ? (to === "ALL" || to === me.club) : false;
export const canSee = (me, a) => me.role === "sea-admin" || a.to === "ALL" || a.to === me.club || a.fromClub === me.club;

const reply = (status, body) => ({ statusCode: status, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export async function handler(event) {
  try {
    const me = caller(event.requestContext?.authorizer?.jwt?.claims);
    if (!me.role) return reply(403, { error: "Tu usuario no tiene ningún rol" });
    const route = event.routeKey;
    if (route === "GET /avisos") {
      const items = (await db.send(new ScanCommand({ TableName: TABLE }))).Items || [];
      const list = items.filter((a) => canSee(me, a)).sort((a, b) => (a.pinned === b.pinned ? b.createdAt.localeCompare(a.createdAt) : a.pinned ? -1 : 1));
      return reply(200, { me, clubs: CLUBS, categories: CATEGORIES, canPost: me.role === "sea-admin" || me.role === "club-admin", avisos: list });
    }
    if (route === "POST /avisos") {
      const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : event.body;
      let b; try { b = JSON.parse(raw || "{}"); } catch { return reply(400, { error: "Datos no válidos" }); }
      const title = String(b.title || "").trim().slice(0, 120), body = String(b.body || "").trim().slice(0, 1500);
      const to = String(b.to || ""), category = CATEGORIES.includes(b.category) ? b.category : "General";
      if (!title || !body) return reply(400, { error: "Escribe un título y un mensaje" });
      if (!canPostTo(me, to)) return reply(403, { error: "No puedes publicar avisos para ese destino" });
      const item = { id: randomUUID(), title, body, to, category, pinned: !!b.pinned && me.role === "sea-admin",
        fromClub: me.role === "sea-admin" ? "SEA" : me.club, author: me.email, createdAt: new Date().toISOString() };
      await db.send(new PutCommand({ TableName: TABLE, Item: item }));
      return reply(201, item);
    }
    if (route === "DELETE /avisos/{id}") {
      const id = event.pathParameters?.id;
      const item = (await db.send(new GetCommand({ TableName: TABLE, Key: { id } }))).Item;
      if (!item) return reply(404, { error: "No existe" });
      if (!(me.role === "sea-admin" || (me.role === "club-admin" && item.author === me.email))) return reply(403, { error: "No puedes borrar este aviso" });
      await db.send(new DeleteCommand({ TableName: TABLE, Key: { id } }));
      return reply(200, { ok: true });
    }
    return reply(404, { error: "Ruta desconocida" });
  } catch (e) {
    console.error(e);
    return reply(500, { error: "Error interno" });
  }
}
