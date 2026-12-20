// @ts-nocheck
// AS Run : rappels (Supabase Edge Function, Deno).
// Appelée toutes les heures par pg_cron (action "cron", protégée par ?key=NOTIFY_KEY),
// et par l'appli pour une notification de test (action "test", utilisateur connecté).
// Web Push chiffré (RFC 8291, aes128gcm) et signé VAPID (RFC 8292) avec WebCrypto seul : aucune dépendance.
// Clés : table public.as_secrets (vapid_pub, vapid_priv créées au premier appel ; notify_key créée par le SQL).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

/* ===================== Web Push (WebCrypto) ===================== */
const te = new TextEncoder();
const b64uDec = (s) => { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
const b64uEnc = (b) => { let s = ""; new Uint8Array(b).forEach((x) => (s += String.fromCharCode(x))); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; a.forEach((x) => { o.set(x, i); i += x.length; }); return o; };
const hkdf = async (salt, ikm, info, len) => {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
};

export async function encryptPayload(text, p256dh, authSecret) {
  const ua = b64uDec(p256dh), auth = b64uDec(authSecret);
  const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const as = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", ua, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, kp.privateKey, 256));
  const ikm = await hkdf(auth, ecdh, cat(te.encode("WebPush: info\0"), ua, as), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(te.encode(text), new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  return cat(salt, rs, new Uint8Array([as.length]), as, ct);
}

let vapidKey = null;
async function vapidHeader(endpoint, pub, priv, subject) {
  if (!vapidKey) {
    const p = b64uDec(pub);
    vapidKey = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: b64uEnc(p.slice(1, 33)), y: b64uEnc(p.slice(33, 65)), d: priv, ext: true },
      { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  }
  const h = b64uEnc(te.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const c = b64uEnc(te.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, vapidKey, te.encode(h + "." + c));
  return `vapid t=${h}.${c}.${b64uEnc(sig)}, k=${pub}`;
}

export async function sendPush(sub, msg, env) {
  const body = await encryptPayload(JSON.stringify(msg), sub.p256dh, sub.auth);
  const r = await fetch(sub.endpoint, {
    method: "POST",
    headers: { Authorization: await vapidHeader(sub.endpoint, env.pub, env.priv, env.subject), TTL: "43200", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", Urgency: "normal" },
    body,
  });
  return r.status;
}

/* ===================== Décision : quoi envoyer, à qui, quand ===================== */
const DAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const addD = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const dow = (d) => new Date(d + "T12:00:00Z").getUTCDay();
const monday = (d) => addD(d, -((dow(d) + 6) % 7));
export const localNow = (tz, now) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz || "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour };
};
const plural = (n, s) => `${n} ${s}${n > 1 ? "s" : ""}`;
const fmtKm = (k) => (Math.round(k * 10) / 10).toLocaleString("fr-FR");
export const WEEK_HOUR = 19;

// prefs.notif = { on, h, day, miss, week } ; prefs.push = { tz, streak, goal, w: [{ m, calm, it: [{ date, n, mn, adj }] }] }
// runs = [{ date, km, min, xp }] des ~15 derniers jours ; renvoie [{ kind, title, body, tag }]
export function decide(prefs, runs, now) {
  const N = prefs && prefs.notif, P = prefs && prefs.push;
  if (!N || !N.on || !P || !Array.isArray(P.w)) return [];
  const { date: t, hour } = localNow(P.tz, now);
  const items = P.w.flatMap((w) => (w.it || []).map((i) => ({ ...i, calm: !!w.calm })));
  const ran = (d) => runs.some((r) => r.date === d);
  const lastRun = runs.map((r) => r.date).sort().pop();
  const active = lastRun && lastRun >= addD(t, -14);
  const out = [];
  const h = Number.isFinite(+N.h) ? +N.h : 18;

  if (hour === h) {
    const it = items.find((i) => i.date === t);
    if (it && N.day !== false && !ran(t)) {
      const when = h >= 17 ? "Ce soir" : h < 11 ? "Ce matin" : "Aujourd’hui";
      const body = it.adj ? `Adaptée par ton coach : ${it.adj}.`
        : P.streak > 0 ? `Ta série de ${plural(P.streak, "semaine")} est en jeu.`
        : P.goal ? `Une séance de plus vers ton objectif : ${P.goal}.` : "Chaque séance compte : on y va ?";
      out.push({ kind: "day", title: `${when} : ${it.n} · ${it.mn} min`, body, tag: "rq-day" });
    } else if (!it && N.miss !== false && active) {
      const y = addD(t, -1), mi = items.find((i) => i.date === y);
      if (mi && !mi.calm && !/^Non faite/.test(mi.adj || "") && !ran(y) && !ran(t)) {
        out.push({ kind: "miss", title: `Ta séance d’hier n’est pas enregistrée`,
          body: `${mi.n} prévue ${DAYS[dow(y)]}. Tu l’as faite ? Enregistre-la pour garder ta série. Sinon pas grave : ton coach réorganise ta semaine.`, tag: "rq-miss" });
      }
    }
  }

  if (dow(t) === 0 && hour === WEEK_HOUR && N.week !== false) {
    const m = monday(t), wk = P.w.find((w) => w.m === m), nx = P.w.find((w) => w.m === addD(m, 7));
    const rs = runs.filter((r) => r.date >= m && r.date <= t), planned = wk ? (wk.it || []).length : 0;
    if (rs.length || active) {
      const km = rs.reduce((a, r) => a + (+r.km || 0), 0), xp = rs.reduce((a, r) => a + (+r.xp || 0), 0);
      const perfect = planned > 0 && rs.length >= planned;
      let body = rs.length
        ? `${planned ? `${rs.length} / ${planned} séances` : plural(rs.length, "séance")} · ${fmtKm(km)} km · +${xp.toLocaleString("fr-FR")} XP.` + (perfect ? " Semaine parfaite : bonus de 300 XP !" : "")
        : "Pas de course cette semaine. Nouvelle semaine, nouveau départ.";
      const f = nx && (nx.it || [])[0];
      if (nx && nx.calm) body += " La semaine prochaine est allégée : tu récupères pour mieux progresser.";
      else if (f) body += ` Première séance ${DAYS[dow(f.date)]} : ${f.n}.`;
      out.push({ kind: "week", title: perfect ? "Bilan : semaine parfaite" : "Ton bilan de la semaine", body, tag: "rq-week" });
    }
  }
  return out;
}

/* ===================== Serveur ===================== */
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

if (typeof Deno !== "undefined") Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const body = await req.json().catch(() => ({}));
  // Clés VAPID et clé du planificateur : rangées dans public.as_secrets (lisible par le serveur seul).
  // Les clés VAPID sont créées ici au premier appel : personne n'a à les copier.
  const { data: rows } = await admin.from("as_secrets").select("k,v");
  const sec = Object.fromEntries((rows ?? []).map((r) => [r.k, r.v]));
  if (!sec.vapid_pub || !sec.vapid_priv) {
    const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
    sec.vapid_pub = b64uEnc(await crypto.subtle.exportKey("raw", kp.publicKey)); sec.vapid_priv = jwk.d;
    await admin.from("as_secrets").upsert([{ k: "vapid_pub", v: sec.vapid_pub }, { k: "vapid_priv", v: sec.vapid_priv }], { onConflict: "k", ignoreDuplicates: true });
    const { data: again } = await admin.from("as_secrets").select("k,v").in("k", ["vapid_pub", "vapid_priv"]);
    (again ?? []).forEach((r) => (sec[r.k] = r.v));
  }
  const env = { pub: sec.vapid_pub, priv: sec.vapid_priv, subject: "https://propartmicro-ctrl.github.io/as-run/" };
  if (body.action === "vapid") return json({ key: env.pub });

  const deliver = async (subs, msg) => {
    let ok = 0;
    for (const s of subs) {
      try {
        const st = await sendPush(s, { ...msg, url: "./" }, env);
        if (st === 404 || st === 410) await admin.from("push_subs").delete().eq("endpoint", s.endpoint);
        else if (st < 300) ok++;
      } catch (_) { /* abonnement illisible : ignoré */ }
    }
    return ok;
  };

  if (body.action === "test") {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ error: "unauthorized" }, 401);
    const { data: subs } = await admin.from("push_subs").select("*").eq("user_id", user.id);
    if (!subs || !subs.length) return json({ error: "no_sub" }, 400);
    const sent = await deliver(subs, { title: "AS Run", body: "Les rappels fonctionnent. À ta prochaine séance !", tag: "rq-test" });
    return json({ sent });
  }

  // Appel planifié (pg_cron)
  const key = new URL(req.url).searchParams.get("key") ?? "";
  if (!sec.notify_key || key !== sec.notify_key) return json({ error: "forbidden" }, 403);
  const now = new Date();
  const { data: subs, error } = await admin.from("push_subs").select("*");
  if (error) return json({ error: "db" }, 500);
  const byUser = new Map();
  (subs ?? []).forEach((s) => byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s]));
  const ids = [...byUser.keys()];
  if (!ids.length) return json({ users: 0, sent: 0 });
  const { data: profs } = await admin.from("profiles").select("id,prefs").in("id", ids);
  const since = addD(now.toISOString().slice(0, 10), -16);
  const { data: runs } = await admin.from("runs").select("user_id,date,data").in("user_id", ids).gte("date", since);
  let sent = 0;
  for (const p of profs ?? []) {
    const rs = (runs ?? []).filter((r) => r.user_id === p.id).map((r) => ({ date: r.date, km: r.data?.km, min: r.data?.min, xp: r.data?.xp }));
    const msgs = decide(p.prefs, rs, now);
    for (const m of msgs) {
      const day = localNow(p.prefs?.push?.tz, now).date;
      const { data: ins } = await admin.from("push_log").upsert({ user_id: p.id, day, kind: m.kind }, { onConflict: "user_id,day,kind", ignoreDuplicates: true }).select();
      if (!ins || !ins.length) continue; // déjà envoyé aujourd'hui
      sent += await deliver(byUser.get(p.id), m);
    }
  }
  await admin.from("push_log").delete().lt("day", addD(now.toISOString().slice(0, 10), -30));
  return json({ users: ids.length, sent });
});
