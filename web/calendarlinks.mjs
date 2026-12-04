// "Añadir a Google Calendar" link and .ics file for one event. No Google login or API needed:
// Google's public "create event" page opens pre-filled, and the .ics file works in Google, Apple and Outlook calendars.
// Events with a time last 2 hours by default; events without a time are all-day.

const pad = (n) => String(n).padStart(2, "0");
const compact = (date) => date.replaceAll("-", "");                       // 2026-12-18 -> 20261218
function nextDay(date) {
  const d = new Date(date + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
function endOf(date, time, hours = 2) {                                    // local wall-clock + 2h
  const [h, m] = time.split(":").map(Number);
  const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), h + hours, m));
  return { date: d.toISOString().slice(0, 10), time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` };
}
const stamp = (date, time) => `${compact(date)}T${time.replace(":", "")}00`;

export function googleCalendarUrl(ev, tz = "Europe/Madrid") {
  let dates;
  if (ev.time) { const e = endOf(ev.date, ev.time); dates = `${stamp(ev.date, ev.time)}/${stamp(e.date, e.time)}`; }
  else dates = `${compact(ev.date)}/${compact(nextDay(ev.date))}`;
  const p = new URLSearchParams({
    action: "TEMPLATE", text: ev.title || "Evento SEA", dates, ctz: tz,
    details: `Evento ${ev.club === "SEA" ? "de la SEA" : "del club " + ev.club} (Spanish Entrepreneurship Association).`,
    location: ev.place || "",
  });
  return "https://calendar.google.com/calendar/render?" + p.toString();
}

const icsText = (s) => String(s ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

export function icsFile(ev, tz = "Europe/Madrid", now = new Date()) {
  const dtstamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//SEA//Directorio//ES", "CALSCALE:GREGORIAN", "BEGIN:VEVENT",
    `UID:${ev.id || compact(ev.date) + "-" + Math.random().toString(36).slice(2)}@sea-directorio`, `DTSTAMP:${dtstamp}`];
  if (ev.time) {
    const e = endOf(ev.date, ev.time);
    lines.push(`DTSTART;TZID=${tz}:${stamp(ev.date, ev.time)}`, `DTEND;TZID=${tz}:${stamp(e.date, e.time)}`);
  } else {
    lines.push(`DTSTART;VALUE=DATE:${compact(ev.date)}`, `DTEND;VALUE=DATE:${compact(nextDay(ev.date))}`);
  }
  lines.push(`SUMMARY:${icsText(ev.title)}`);
  if (ev.place) lines.push(`LOCATION:${icsText(ev.place)}`);
  lines.push(`DESCRIPTION:${icsText(`Evento ${ev.club === "SEA" ? "de la SEA" : "del club " + ev.club}`)}`, "END:VEVENT", "END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}
