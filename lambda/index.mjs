// Member API. API Gateway checks the Cognito login token before calling this,
// so every request here comes from a signed-in user.
// Roles = Cognito groups in the token: "admin" can add, edit and remove, "member" can view.
// Which fields a record has is set by the FIELDS env var, e.g. "name,email,role:admin|member".
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand, GetCommand, PutCommand, DeleteCommand } from "@aws-sdk/lib-dynamodb";
import { randomUUID } from "node:crypto";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE = process.env.TABLE_NAME;
const FIELDS = (process.env.FIELDS || "name,email").split(",").map((f) => {
  const [key, opts] = f.trim().split(":");
  return { key, options: opts ? opts.split("|") : null };
});

const reply = (statusCode, body) => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Turns a request body into clean field values, or returns an error message.
function cleanFields(body) {
  const out = {};
  for (const { key, options } of FIELDS) {
    let v = String(body[key] ?? "").trim().slice(0, 200);
    if (options && !options.includes(v)) v = options[options.length - 1];
    if (key === "email" && v && !EMAIL_RE.test(v)) return { error: "That email doesn't look right" };
    out[key] = v;
  }
  if (!out[FIELDS[0].key]) return { error: `${FIELDS[0].key} is required` };
  return { values: out };
}

function parse(event) {
  try { return JSON.parse(event.body || "{}"); } catch { return null; }
}

// The HTTP API passes groups as a string like "[admin member]".
function groupsOf(event) {
  const raw = event.requestContext?.authorizer?.jwt?.claims?.["cognito:groups"];
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  return String(raw).replace(/^\[|\]$/g, "").split(/[ ,]+/).filter(Boolean);
}

export const handler = async (event) => {
  const groups = groupsOf(event);
  const isAdmin = groups.includes("admin");
  const who = event.requestContext?.authorizer?.jwt?.claims?.email || "unknown";
  if (!isAdmin && !groups.includes("member")) return reply(403, { error: "You are not in any group" });

  try {
    switch (event.routeKey) {
      case "GET /me": {
        return reply(200, { email: who, groups, isAdmin, fields: FIELDS });
      }
      case "GET /members": {
        const items = [];
        let ExclusiveStartKey;
        do {
          const out = await db.send(new ScanCommand({ TableName: TABLE, ExclusiveStartKey }));
          items.push(...(out.Items || []));
          ExclusiveStartKey = out.LastEvaluatedKey;
        } while (ExclusiveStartKey);
        const first = FIELDS[0].key;
        items.sort((a, b) => String(a[first] ?? "").localeCompare(String(b[first] ?? "")));
        return reply(200, items);
      }
      case "POST /members": {
        if (!isAdmin) return reply(403, { error: "Only admins can add members" });
        const body = parse(event);
        if (!body) return reply(400, { error: "Bad JSON" });
        const { values, error } = cleanFields(body);
        if (error) return reply(400, { error });
        const item = { id: randomUUID(), ...values, createdAt: new Date().toISOString(), createdBy: who };
        await db.send(new PutCommand({ TableName: TABLE, Item: item }));
        return reply(201, item);
      }
      case "PUT /members/{id}": {
        if (!isAdmin) return reply(403, { error: "Only admins can edit members" });
        const body = parse(event);
        if (!body) return reply(400, { error: "Bad JSON" });
        const { values, error } = cleanFields(body);
        if (error) return reply(400, { error });
        const id = event.pathParameters.id;
        const old = await db.send(new GetCommand({ TableName: TABLE, Key: { id } }));
        if (!old.Item) return reply(404, { error: "Member not found" });
        const item = { ...old.Item, ...values, id, updatedAt: new Date().toISOString(), updatedBy: who };
        await db.send(new PutCommand({ TableName: TABLE, Item: item }));
        return reply(200, item);
      }
      case "DELETE /members/{id}": {
        if (!isAdmin) return reply(403, { error: "Only admins can remove members" });
        await db.send(new DeleteCommand({ TableName: TABLE, Key: { id: event.pathParameters.id } }));
        return reply(200, { deleted: event.pathParameters.id });
      }
      default:
        return reply(404, { error: "Not found" });
    }
  } catch (err) {
    console.error(err);
    return reply(500, { error: "Server error" });
  }
};
