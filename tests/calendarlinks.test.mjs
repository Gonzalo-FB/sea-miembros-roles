// Offline tests for the Google Calendar link and .ics file. Run: node --test tests/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { googleCalendarUrl, icsFile } from "../web/calendarlinks.mjs";

const timed = { id: "abc", title: "Cena, club; y más", date: "2026-12-31", time: "23:00", place: "Madrid", club: "UC3M" };
const allDay = { id: "def", title: "Networking", date: "2026-12-12", time: "", place: "", club: "SEA" };

test("Google link: timed event lasts 2 hours and can cross midnight", () => {
  const u = new URL(googleCalendarUrl(timed));
  assert.equal(u.origin + u.pathname, "https://calendar.google.com/calendar/render");
  assert.equal(u.searchParams.get("action"), "TEMPLATE");
  assert.equal(u.searchParams.get("dates"), "20261231T230000/20270101T010000");
  assert.equal(u.searchParams.get("ctz"), "Europe/Madrid");
  assert.equal(u.searchParams.get("text"), "Cena, club; y más");
  assert.equal(u.searchParams.get("location"), "Madrid");
});

test("Google link: all-day event", () => {
  assert.equal(new URL(googleCalendarUrl(allDay)).searchParams.get("dates"), "20261212/20261213");
});

test(".ics file: valid structure, escaping, all-day and timed", () => {
  const t = icsFile(timed, "Europe/Madrid", new Date("2026-12-04T10:00:00Z"));
  assert.ok(t.startsWith("BEGIN:VCALENDAR\r\n") && t.endsWith("END:VCALENDAR\r\n"));
  assert.ok(t.includes("DTSTART;TZID=Europe/Madrid:20261231T230000\r\n"));
  assert.ok(t.includes("DTEND;TZID=Europe/Madrid:20270101T010000\r\n"));
  assert.ok(t.includes("SUMMARY:Cena\\, club\\; y más\r\n"));
  assert.ok(t.includes("UID:abc@sea-directorio\r\n"));
  assert.ok(t.includes("DTSTAMP:20261204T100000Z\r\n"));
  const a = icsFile(allDay);
  assert.ok(a.includes("DTSTART;VALUE=DATE:20261212\r\n") && a.includes("DTEND;VALUE=DATE:20261213\r\n"));
  assert.ok(!a.includes("LOCATION:"));
});
