// Permission and validation rules for the SEA member database.
// Pure functions with no AWS calls, so they can be unit-tested offline (see tests/rules.test.mjs).

// From least to most power. Moderators review join requests and see their club's activity,
// but cannot change member records or roles.
export const ROLES = ["member", "moderator", "club-admin", "sea-admin"];
export const DEFAULT_CLUBS = ["UC3M", "UPM", "ICADE", "UCJC", "UCM", "UE", "CUNEF"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Who is calling, from the Cognito ID token claims that API Gateway passes on.
export function callerFromClaims(c = {}) {
  const raw = c["cognito:groups"];
  const groups = !raw ? [] : Array.isArray(raw) ? raw
    : String(raw).replace(/^\[|\]$/g, "").split(/[ ,]+/).filter(Boolean);
  const role = groups.includes("sea-admin") ? "sea-admin"
    : groups.includes("club-admin") ? "club-admin"
    : groups.includes("moderator") ? "moderator"
    : groups.includes("member") ? "member" : null;
  return { email: String(c.email || "").toLowerCase(), club: c["custom:club"] || null, role };
}

// May this user change this member record (edit, remove, give or remove access)?
export function canManage(me, item) {
  if (!me?.role || !item) return false;
  if (me.role === "sea-admin") return true;
  if (me.role === "club-admin") return item.club === me.club && item.role !== "sea-admin";
  return false;
}

// May this user add members to this club (and import CSV)? Admins only.
export function canAdminClub(me, club) {
  if (me?.role === "sea-admin") return true;
  return me?.role === "club-admin" && me.club === club;
}

// May this user review join requests and see the activity log of this club? Admins and moderators.
export function canReviewClub(me, club) {
  if (me?.role === "sea-admin") return true;
  return (me?.role === "club-admin" || me?.role === "moderator") && me.club === club;
}

// Roles a user may hand out. Club admins can name moderators and other club admins, never SEA admins.
export function assignableRoles(me) {
  if (me?.role === "sea-admin") return ROLES;
  if (me?.role === "club-admin") return ROLES.filter((r) => r !== "sea-admin");
  return [];
}

// What a user may see of a member record.
// Admins (SEA and club) and the person themself see everything. Everyone else sees the public profile
// (name, club, position, role, bio, skills, LinkedIn); email and phone only if the person opted in.
export function visibleMember(me, item) {
  const full = me.role === "sea-admin" || me.role === "club-admin" || item.email === me.email;
  if (full) return item;
  const { email, phone, ...rest } = item;
  return { ...rest, email: item.showEmail ? email : "", phone: item.showPhone ? (phone || "") : "" };
}

// Clean the profile part of a record (editable by the person themself or by an admin who manages them).
export function cleanProfile(body) {
  const bio = String(body?.bio ?? "").trim().slice(0, 280);
  const rawSkills = Array.isArray(body?.skills) ? body.skills : String(body?.skills ?? "").split(",");
  const seen = new Set();
  const skills = rawSkills.map((x) => String(x).trim().replace(/\s+/g, " ").slice(0, 30))
    .filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase())).slice(0, 10);
  const linkedin = String(body?.linkedin ?? "").trim().slice(0, 200);
  if (linkedin && !/^https:\/\/([a-z]{2,3}\.)?linkedin\.com\/[^\s<>"]+$/i.test(linkedin)) return { error: "El enlace de LinkedIn debe empezar por https://linkedin.com/ o https://www.linkedin.com/" };
  const phone = String(body?.phone ?? "").trim();
  if (phone && !/^\+?[0-9 ()-]{6,20}$/.test(phone)) return { error: "El teléfono no es válido" };
  return { values: { bio, skills, linkedin, phone, showEmail: body?.showEmail === true, showPhone: body?.showPhone === true } };
}

// Clean the fields of a member record. Club admins are kept inside their club and can't create SEA admins.
export function cleanMember(body, me, clubs = DEFAULT_CLUBS) {
  const v = {
    name: String(body?.name ?? "").trim().slice(0, 100),
    email: String(body?.email ?? "").trim().toLowerCase().slice(0, 120),
    club: String(body?.club ?? "").trim(),
    position: String(body?.position ?? "").trim().slice(0, 80),
    role: ROLES.includes(body?.role) ? body.role : "member",
  };
  if (!v.name) return { error: "El nombre es obligatorio" };
  if (!EMAIL_RE.test(v.email)) return { error: "El email no es válido" };
  if (me.role === "club-admin") {
    v.club = me.club;
    if (v.role === "sea-admin") return { error: "Solo un admin SEA puede nombrar admins SEA" };
  }
  if (!clubs.includes(v.club)) return { error: "Elige un club de la lista" };
  return { values: v };
}

// Clean a public join request (no login needed, so stricter and smaller).
export function cleanJoinRequest(body, clubs = DEFAULT_CLUBS) {
  const v = {
    name: String(body?.name ?? "").trim().slice(0, 100),
    email: String(body?.email ?? "").trim().toLowerCase().slice(0, 120),
    club: String(body?.club ?? "").trim(),
    message: String(body?.message ?? "").trim().slice(0, 500),
  };
  if (body?.website) return { error: "spam" }; // hidden honeypot field: people never fill it
  if (!v.name) return { error: "El nombre es obligatorio" };
  if (!EMAIL_RE.test(v.email)) return { error: "El email no es válido" };
  if (!clubs.includes(v.club)) return { error: "Elige un club de la lista" };
  return { values: v };
}

// Rules for changing an existing record, beyond canManage.
export function editProblem(me, old, values) {
  if (old.hasAccess && values.email !== old.email) return "No se puede cambiar el email de alguien con acceso. Quítale el acceso primero.";
  if (old.email === me.email && values.role !== old.role) return "No puedes cambiar tu propio rol";
  return null;
}

// Parse a CSV file (header row; columns nombre/name, email, club, cargo/position, rol/role).
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  const s = String(text ?? "").replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === "," || ch === ";") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  if (!rows.length) return [];
  const alias = { nombre: "name", name: "name", email: "email", correo: "email", club: "club",
    cargo: "position", position: "position", rol: "role", role: "role" };
  const head = rows[0].map((h) => alias[h.trim().toLowerCase()] || null);
  return rows.slice(1).map((r) => Object.fromEntries(head.map((k, i) => [k, (r[i] ?? "").trim()]).filter(([k]) => k)));
}

const ROLE_ALIASES = { "admin sea": "sea-admin", "admin de club": "club-admin", "moderador": "moderator", "miembro": "member" };
export const normaliseRole = (r) => ROLE_ALIASES[String(r || "").toLowerCase()] || r;
