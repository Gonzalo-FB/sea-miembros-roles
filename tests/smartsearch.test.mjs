// Offline tests for the no-AI smart search. Run: node --test tests/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseQuery } from "../web/smartsearch.mjs";

const known = { clubs: ["UC3M", "UPM", "ICADE", "UCJC", "UCM", "UE", "CUNEF"],
  skills: ["Fintech", "Finanzas", "IA", "Programación", "Marketing", "Diseño", "Eventos", "Redes sociales", "Derecho"] };
const q = (s) => parseQuery(s, known);

test("club and skill from a plain sentence", () => {
  const r = q("miembro de UPM que sepa de fintech");
  assert.equal(r.club, "UPM"); assert.equal(r.skill, "Fintech"); assert.equal(r.role, ""); assert.equal(r.text, "");
});

test("university names, accents and capitals", () => {
  assert.equal(q("gente de la Politécnica").club, "UPM");
  assert.equal(q("alguien de la Carlos III").club, "UC3M");
  assert.equal(q("Complutense").club, "UCM");
  assert.equal(q("busco a alguien de la universidad europea").club, "UE");
  assert.equal(q("COMILLAS").club, "ICADE");
});

test("roles", () => {
  assert.equal(q("moderadores de UC3M").role, "moderator");
  assert.equal(q("admins de club").role, "club-admin");
  assert.equal(q("admin SEA").role, "sea-admin");
  assert.equal(q("miembros de CUNEF").role, ""); // "miembros" alone is not a filter
});

test("skills: exact, multi-word and synonyms", () => {
  assert.equal(q("quién lleva redes sociales").skill, "Redes sociales");
  assert.equal(q("alguien que sepa programar").skill, "Programación");
  assert.equal(q("inteligencia artificial en ICADE").skill, "IA");
  assert.equal(q("diseñadora").skill, "Diseño");
  assert.equal(q("finanzas").skill, "Finanzas"); // not Fintech
});

test("leftover words become normal search; nothing invented", () => {
  const r = q("Lucía de UC3M");
  assert.equal(r.club, "UC3M"); assert.equal(r.text, "lucia");
  assert.deepEqual(q(""), { club: "", role: "", skill: "", text: "", understood: [] });
  assert.equal(q("x".repeat(500)).text.length, 200);
  assert.equal(q("<script>alert(1)</script>").text, "script alert script"); // symbols dropped, plain words kept
});

test("only uses skills that exist in the directory", () => {
  assert.equal(parseQuery("fintech", { clubs: known.clubs, skills: [] }).skill, "");
  assert.equal(parseQuery("fintech", { clubs: known.clubs, skills: [] }).text, "fintech");
});
