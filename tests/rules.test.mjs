// Offline unit tests for the permission rules. Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  callerFromClaims, canManage, canAdminClub, canReviewClub, assignableRoles, visibleMember, cleanMember, cleanProfile,
  visibleEvent, canManageEvents, cleanEvent,
  cleanJoinRequest, editProblem, parseCsv, normaliseRole,
} from "../lambda/rules.mjs";

const sea = { role: "sea-admin", club: "UC3M", email: "sea@x.es" };
const uc3mAdmin = { role: "club-admin", club: "UC3M", email: "a@uc3m.es" };
const member = { role: "member", club: "UC3M", email: "m@uc3m.es" };
const mod = { role: "moderator", club: "UC3M", email: "mod@uc3m.es" };
const rec = (club, role = "member", extra = {}) => ({ id: "1", name: "N", email: "n@x.es", club, role, ...extra });

test("roles come from Cognito groups, strongest wins", () => {
  assert.equal(callerFromClaims({ "cognito:groups": "[member club-admin]" }).role, "club-admin");
  assert.equal(callerFromClaims({ "cognito:groups": ["sea-admin", "member"] }).role, "sea-admin");
  assert.equal(callerFromClaims({}).role, null);
  assert.deepEqual(callerFromClaims({ email: "A@B.ES", "custom:club": "UPM", "cognito:groups": "[member]" }),
    { email: "a@b.es", club: "UPM", role: "member" });
});

test("SEA admin manages every club", () => {
  for (const club of ["UC3M", "UPM", "CUNEF"]) assert.ok(canManage(sea, rec(club, "sea-admin")));
  assert.ok(canAdminClub(sea, "UCM"));
});

test("club admin manages only own club and never SEA admins", () => {
  assert.ok(canManage(uc3mAdmin, rec("UC3M")));
  assert.ok(canManage(uc3mAdmin, rec("UC3M", "club-admin")));
  assert.ok(!canManage(uc3mAdmin, rec("UPM")));
  assert.ok(!canManage(uc3mAdmin, rec("UC3M", "sea-admin")));
  assert.ok(canAdminClub(uc3mAdmin, "UC3M"));
  assert.ok(!canAdminClub(uc3mAdmin, "UPM"));
});

test("member manages nothing", () => {
  assert.ok(!canManage(member, rec("UC3M")));
  assert.ok(!canAdminClub(member, "UC3M"));
  assert.ok(!canManage({ role: null }, rec("UC3M")));
});

test("privacy: email and phone are opt-in; admins and the person see everything", () => {
  const priv = rec("UC3M", "member", { phone: "600", bio: "Hola", skills: ["IA"] });
  const open = rec("UPM", "member", { phone: "600", showEmail: true, showPhone: true });
  assert.equal(visibleMember(member, priv).email, "");
  assert.equal(visibleMember(member, priv).phone, "");
  assert.equal(visibleMember(member, priv).bio, "Hola");
  assert.deepEqual(visibleMember(member, priv).skills, ["IA"]);
  assert.equal(visibleMember(member, open).email, "n@x.es");
  assert.equal(visibleMember(member, open).phone, "600");
  assert.equal(visibleMember(uc3mAdmin, rec("UPM", "member", { phone: "600" })).phone, "600");
  assert.equal(visibleMember(sea, priv).email, "n@x.es");
  assert.equal(visibleMember({ ...member, email: "n@x.es" }, priv).phone, "600");
});

test("profile validation", () => {
  const v = cleanProfile({ bio: "x".repeat(400), skills: "Fintech, fintech, IA, , " + "y".repeat(50), showEmail: true, showPhone: "yes" }).values;
  assert.equal(v.bio.length, 280);
  assert.deepEqual(v.skills, ["Fintech", "IA", "y".repeat(30)]);
  assert.equal(v.showEmail, true); assert.equal(v.showPhone, false);
  assert.equal(cleanProfile({ skills: Array.from({ length: 15 }, (_, i) => "s" + i) }).values.skills.length, 10);
  assert.ok(cleanProfile({ linkedin: "https://evil.com/in/x" }).error);
  assert.ok(cleanProfile({ linkedin: "javascript:alert(1)" }).error);
  assert.equal(cleanProfile({ linkedin: "https://www.linkedin.com/in/ana" }).values.linkedin, "https://www.linkedin.com/in/ana");
  assert.ok(cleanProfile({ phone: "call me" }).error);
  assert.equal(cleanProfile({ phone: "+34 600 000 000" }).values.phone, "+34 600 000 000");
});

test("member record validation", () => {
  assert.equal(cleanMember({ email: "a@b.es", club: "UPM" }, sea).error, "El nombre es obligatorio");
  assert.equal(cleanMember({ name: "A", email: "nope", club: "UPM" }, sea).error, "El email no es válido");
  assert.equal(cleanMember({ name: "A", email: "a@b.es", club: "MIT" }, sea).error, "Elige un club de la lista");
  const ok = cleanMember({ name: " Ana ", email: "ANA@B.ES", club: "UPM", role: "weird" }, sea).values;
  assert.deepEqual(ok, { name: "Ana", email: "ana@b.es", club: "UPM", position: "", role: "member" });
});

test("club admin input is forced into own club and can't create SEA admins", () => {
  assert.equal(cleanMember({ name: "A", email: "a@b.es", club: "UPM" }, uc3mAdmin).values.club, "UC3M");
  assert.ok(cleanMember({ name: "A", email: "a@b.es", club: "UC3M", role: "sea-admin" }, uc3mAdmin).error);
  assert.equal(cleanMember({ name: "A", email: "a@b.es", club: "UC3M", role: "club-admin" }, uc3mAdmin).values.role, "club-admin");
});

test("edit rules: no email change with access, no own role change", () => {
  assert.ok(editProblem(sea, rec("UPM", "member", { hasAccess: true }), { email: "other@x.es", role: "member" }));
  assert.equal(editProblem(sea, rec("UPM", "member", { hasAccess: false }), { email: "other@x.es", role: "member" }), null);
  assert.ok(editProblem(sea, { ...rec("UC3M", "sea-admin"), email: "sea@x.es" }, { email: "sea@x.es", role: "member" }));
});

test("join requests: validated, honeypot blocks bots", () => {
  assert.ok(cleanJoinRequest({ name: "A", email: "a@b.es", club: "UPM", website: "http://spam" }).error);
  assert.ok(cleanJoinRequest({ name: "A", email: "x", club: "UPM" }).error);
  assert.equal(cleanJoinRequest({ name: "A", email: "a@b.es", club: "UPM", message: "Hola" }).values.message, "Hola");
});

test("CSV import: Spanish headers, quotes, semicolons, BOM", () => {
  const rows = parseCsv('﻿Nombre;Email;Club;Cargo;Rol\r\n"Ruiz, Ana";ana@x.es;UPM;Eventos;Miembro\n\nLuis;luis@x.es;UCM;"Dice ""hola""";admin de club\n');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { name: "Ruiz, Ana", email: "ana@x.es", club: "UPM", position: "Eventos", role: "Miembro" });
  assert.equal(rows[1].position, 'Dice "hola"');
  assert.equal(normaliseRole(rows[1].role), "club-admin");
  assert.deepEqual(parseCsv(""), []);
});

test("moderator: reviews own club's requests and log, changes nothing", () => {
  assert.equal(callerFromClaims({ "cognito:groups": "[member moderator]" }).role, "moderator");
  assert.equal(callerFromClaims({ "cognito:groups": "[moderator club-admin]" }).role, "club-admin");
  assert.ok(canReviewClub(mod, "UC3M"));
  assert.ok(!canReviewClub(mod, "UPM"));
  assert.ok(!canAdminClub(mod, "UC3M"));
  assert.ok(!canManage(mod, rec("UC3M")));
  assert.deepEqual(assignableRoles(mod), []);
  assert.equal(visibleMember(mod, rec("UPM")).email, "");
  assert.equal(visibleMember(mod, rec("UC3M", "member", { showEmail: true })).email, "n@x.es");
});

test("who can hand out which roles", () => {
  assert.deepEqual(assignableRoles(sea), ["member", "moderator", "club-admin", "sea-admin"]);
  assert.deepEqual(assignableRoles(uc3mAdmin), ["member", "moderator", "club-admin"]);
  assert.deepEqual(assignableRoles(member), []);
  assert.equal(cleanMember({ name: "A", email: "a@b.es", club: "UC3M", role: "moderator" }, uc3mAdmin).values.role, "moderator");
  assert.ok(canReviewClub(uc3mAdmin, "UC3M") && canReviewClub(sea, "CUNEF") && !canReviewClub(member, "UC3M"));
});

test("calendar: who sees and who manages events", () => {
  const ev = (club) => ({ id: "e", club, title: "T", date: "2026-12-10" });
  assert.ok(visibleEvent(member, ev("UC3M")) && visibleEvent(member, ev("SEA")) && !visibleEvent(member, ev("UPM")));
  assert.ok(visibleEvent(sea, ev("UPM")));
  assert.ok(canManageEvents(sea, "UPM") && canManageEvents(sea, "SEA"));
  assert.ok(canManageEvents(uc3mAdmin, "UC3M") && !canManageEvents(uc3mAdmin, "UPM") && !canManageEvents(uc3mAdmin, "SEA"));
  assert.ok(canManageEvents(mod, "UC3M") && !canManageEvents(mod, "UPM"));
  assert.ok(!canManageEvents(member, "UC3M"));
});

test("calendar: event validation", () => {
  assert.equal(cleanEvent({ title: "Pitch", date: "2026-12-10", club: "UPM" }, uc3mAdmin).values.club, "UC3M");
  assert.equal(cleanEvent({ title: "Pitch", date: "2026-12-10" }, sea).values.club, "SEA");
  assert.equal(cleanEvent({ title: "Pitch", date: "2026-12-10", club: "UPM", time: "18:30" }, sea).values.time, "18:30");
  assert.ok(cleanEvent({ title: "", date: "2026-12-10" }, sea).error);
  assert.ok(cleanEvent({ title: "X", date: "2026-02-30" }, sea).error);
  assert.ok(cleanEvent({ title: "X", date: "10/12/2026" }, sea).error);
  assert.ok(cleanEvent({ title: "X", date: "2026-12-10", time: "25:00" }, sea).error);
  assert.ok(cleanEvent({ title: "X", date: "2026-12-10", club: "MIT" }, sea).error);
  assert.ok(cleanEvent({ title: "X", date: "2026-12-10" }, member).error);
});
