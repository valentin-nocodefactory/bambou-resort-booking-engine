import { json, bad, readJson, clampInt, postWebhook, type Env } from "./_lib";

// Insert best-effort dans une table Supabase via l'API REST (clé anon + policy INSERT).
async function sbInsert(env: Env, table: string, row: Record<string, unknown>): Promise<boolean> {
  const base = env.SUPABASE_URL;
  const key = env.SUPABASE_ANON_KEY;
  if (!base || !key) return false;
  try {
    const r = await fetch(`${base}/rest/v1/${table}`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(row),
    });
    return r.ok;
  } catch {
    return false;
  }
}

const str = (v: unknown, max = 500): string | null => {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s.slice(0, max) : null;
};
const isoDate = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

// Attribution marketing : mappe l'objet `utm` du front vers les colonnes de la table.
const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid"] as const;
function utmCols(b: Record<string, unknown>): Record<string, string | null> {
  const utm = (b.utm && typeof b.utm === "object" ? b.utm : {}) as Record<string, unknown>;
  const out: Record<string, string | null> = {};
  for (const k of UTM_KEYS) out[k] = str(utm[k], 200);
  return out;
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Capture d'une demande « groupe » (7 pers. et +) : aucun hébergement ne tient tout le groupe
// dans le moteur → on propose un formulaire de mise en relation. La demande est stockée dans la
// table Supabase `group_leads` (→ dashboard) ET poussée vers n8n (→ e-mail reservation@…).
// Best-effort : la réponse ne bloque jamais l'UX (le front affiche « envoyé » quoi qu'il arrive).
export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const b = await readJson<Record<string, unknown>>(request);
  const email = str(b.email, 200);
  if (!email || !EMAIL_RE.test(email)) return bad("invalid_email");

  const adults = clampInt(b.adults, 0, 99, 0);
  const children = clampInt(b.children, 0, 99, 0);
  const infants = clampInt(b.infants, 0, 99, 0);
  const lead = {
    session_id: str(b.sessionId, 64),
    first_name: str(b.firstName, 100),
    last_name: str(b.lastName, 100),
    email,
    phone: str(b.phone, 40),
    check_in: isoDate(b.checkIn),
    check_out: isoDate(b.checkOut),
    flexible_dates: !!b.flexibleDates,
    adults,
    children,
    infants,
    people: adults + children,
    message: str(b.message, 4000),
    lang: str(b.lang, 8),
    ...utmCols(b),
  };
  const ok = await sbInsert(env, "group_leads", lead);
  // Notifie n8n (best-effort, tâche de fond) : e-mail équipe (reservation@hotelbambou.fr) / CRM.
  // Repli sur WEBHOOK_VILLA si aucun webhook groupe dédié n'est défini → n8n branche sur `event`.
  waitUntil(
    postWebhook(env.WEBHOOK_GROUP || env.WEBHOOK_VILLA, {
      event: "group.demande",
      timestamp: new Date().toISOString(),
      ...lead,
    }),
  );
  return json({ ok });
};
