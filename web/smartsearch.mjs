// "Búsqueda inteligente" without AI: turns a plain Spanish sentence into the directory's normal filters
// (club, role, skill, free text). It only sets filters, so the server's role and privacy rules still apply.
// Example: "miembros de la Politécnica que sepan de fintech" -> { club: "UPM", skill: "Fintech" }

const norm = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9+#. ]+/g, " ").replace(/\s+/g, " ").trim();

// Ways people name each university / club. Short codes must match a whole word.
const CLUB_ALIASES = [
  ["UC3M", ["uc3m", "carlos iii", "carlos 3", "carlos tercero"]],
  ["UPM", ["upm", "politecnica"]],
  ["ICADE", ["icade", "comillas"]],
  ["UCJC", ["ucjc", "camilo jose cela"]],
  ["UCM", ["ucm", "complutense"]],
  ["UE", ["universidad europea", "europea", "uem", "ue"]],
  ["CUNEF", ["cunef"]],
];

const ROLE_ALIASES = [
  ["sea-admin", ["admin sea", "admins sea", "administrador sea", "administradores sea", "admin de la sea", "admins de la sea"]],
  ["club-admin", ["admin de club", "admins de club", "admin del club", "administrador de club", "administradores de club", "presidentes de club"]],
  ["moderator", ["moderador", "moderadores", "moderadora", "moderadoras"]],
];

// Extra words that point to a skill people may have written differently.
const SKILL_SYNONYMS = {
  ia: ["inteligencia artificial", "ai", "machine learning", "ml"],
  programacion: ["programar", "programador", "programadora", "codigo", "developer", "desarrollador", "desarrolladora", "software"],
  finanzas: ["financiero", "financiera", "finanza"],
  marketing: ["marketing digital", "growth"],
  diseno: ["disenador", "disenadora", "ux", "ui"],
  eventos: ["evento", "organizar eventos"],
  derecho: ["abogado", "abogada", "legal", "juridico"],
};

const STOP = new Set(("a al alguien algun alguna alguno busca buscar busco con cual de del el en encuentra encuentrame " +
  "gente hay la las le lo los me miembro miembros mi para persona personas por que quien quienes sabe saben sepa sepan " +
  "se sobre su sus todo todos un una uno unos y o interesa interesado interesada interesados interesan experiencia " +
  "club clubs universidad uni dame muestrame ensename lista listado ver quiero necesito").split(" "));

const hasPhrase = (text, phrase) => new RegExp(`(^| )${phrase.replace(/[.+#]/g, "\\$&")}( |$)`).test(text);

/**
 * @param {string} input  what the person typed (max 200 characters are read)
 * @param {{ clubs?: string[], skills?: string[] }} known  clubs and skills that exist in the directory
 * @returns {{ club: string, role: string, skill: string, text: string, understood: string[] }}
 */
export function parseQuery(input, known = {}) {
  let text = norm(String(input ?? "").slice(0, 200));
  const out = { club: "", role: "", skill: "", text: "", understood: [] };
  if (!text) return out;
  const clubs = known.clubs || CLUB_ALIASES.map(([c]) => c);
  const strip = (phrase) => { text = text.replace(new RegExp(`(^| )${phrase.replace(/[.+#]/g, "\\$&")}( |$)`, "g"), " ").replace(/\s+/g, " ").trim(); };

  for (const [role, names] of ROLE_ALIASES) {
    const hit = names.sort((a, b) => b.length - a.length).find((n) => hasPhrase(text, n));
    if (hit) { out.role = role; strip(hit); break; }
  }
  for (const [club, names] of CLUB_ALIASES) {
    if (!clubs.includes(club)) continue;
    const hit = names.sort((a, b) => b.length - a.length).find((n) => hasPhrase(text, n));
    if (hit) { out.club = club; strip(hit); break; }
  }
  // Skills: exact skill names first (longest first), then synonyms.
  const skills = (known.skills || []).slice().sort((a, b) => norm(b).length - norm(a).length);
  let skill = skills.find((s) => norm(s) && hasPhrase(text, norm(s)));
  if (skill) strip(norm(skill));
  else {
    for (const s of skills) {
      const syn = SKILL_SYNONYMS[norm(s)] || [];
      const hit = syn.find((w) => hasPhrase(text, w));
      if (hit) { skill = s; strip(hit); break; }
    }
  }
  if (skill) out.skill = skill;

  // Whatever meaningful words are left become normal free-text search.
  out.text = text.split(" ").filter((w) => w.length > 1 && !STOP.has(w)).join(" ");
  if (out.club) out.understood.push(`club ${out.club}`);
  if (out.role) out.understood.push(`rol ${out.role}`);
  if (out.skill) out.understood.push(`habilidad ${out.skill}`);
  if (out.text) out.understood.push(`texto «${out.text}»`);
  return out;
}
