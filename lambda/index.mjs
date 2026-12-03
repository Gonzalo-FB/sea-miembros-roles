// Member API. API Gateway checks the Cognito login token before calling this,
// so every request here comes from a signed-in user.
// Roles = Cognito groups in the token: "admin" can add/remove, "member" can view.
// Which fields a record has is set by the FIELDS env var, e.g. "name,email,role:admin|member".
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand, PutCommand, DeleteCommand } from "@aws-sdk/lib-dynamodb";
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
  if (!isAdmin && !groups.includes("member")) return reply(403, { error: "You are not in any group" });

  try {
    switch (event.routeKey) {
      case "GET /me": {
        const c = event.requestContext.authorizer.jwt.claims;
        return reply(200, { email: c.email, groups, isAdmin, fields: FIELDS });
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
        let body;
        try { body = JSON.parse(event.body || "{}"); } catch { return reply(400, { error: "Bad JSON" }); }
        const item = { id: randomUUID(), createdAt: new Date().toISOString() };
        for (const { key, options } of FIELDS) {
          let v = String(body[key] ?? "").trim().slice(0, 200);
          if (options && !options.includes(v)) v = options[options.length - 1];
          if (v) item[key] = v;
        }
        if (!item[FIELDS[0].key]) return reply(400, { error: `${FIELDS[0].key} is required` });
        await db.send(new PutCommand({ TableName: TABLE, Item: item }));
        return reply(201, item);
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
