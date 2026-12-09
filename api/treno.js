// Proxy verso le API pubbliche Viaggiatreno (Trenitalia/RFI).
// Serve a evitare i blocchi CORS del browser e a normalizzare le risposte.
// Endpoint verificati il 9 dicembre 2026:
//   cercaNumeroTrenoTrenoAutocomplete/{numero}
//   andamentoTreno/{codOrigine}/{numero}/{timestamp}
//   autocompletaStazione/{nome}
//   partenze/{codStazione}/{data}
// Nota: Viaggiatreno risponde su http con uno User-Agent da browser;
// senza UA (o su https da alcuni IP) Akamai può rispondere "Access Denied".

const BASE = "http://www.viaggiatreno.it/infomobilita/resteasy/viaggiatreno";
const UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";

const cache = new Map(); // url -> {at, status, body, type}
const CACHE_MS = 20_000;

async function vt(path) {
  const url = `${BASE}/${path}`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json,text/plain,*/*" },
    signal: AbortSignal.timeout(12_000),
  });
  const body = await res.text();
  const entry = { at: Date.now(), status: res.status, body };
  if (res.ok && body && !body.includes("Access Denied")) cache.set(url, entry);
  return entry;
}

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=20, stale-while-revalidate=40");
  res.end(JSON.stringify(obj));
}

const isNumero = (s) => /^\d{1,6}$/.test(s || "");
const isCodice = (s) => /^S\d{4,6}$/.test(s || "");
const isTimestamp = (s) => /^\d{10,14}$/.test(s || "");

export default async function handler(req, res) {
  try {
    const url = new URL(req.url, "http://localhost");
    const q = Object.fromEntries(url.searchParams);
    const action = q.action;

    if (action === "cerca") {
      if (!isNumero(q.numero)) return send(res, 400, { error: "Numero treno non valido." });
      const r = await vt(`cercaNumeroTrenoTrenoAutocomplete/${q.numero}`);
      // Formato: "3665 - CONEGLIANO - 09/12/26|3665-S02706-1796770800000" (una riga per corsa)
      const corse = r.body
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const [label, key] = l.split("|");
          const parts = (key || "").split("-");
          return {
            label: (label || "").trim(),
            numero: parts[0],
            codOrigine: parts[1],
            timestamp: parts[2],
          };
        })
        .filter((c) => isNumero(c.numero) && isCodice(c.codOrigine) && isTimestamp(c.timestamp));
      return send(res, 200, { corse });
    }

    if (action === "andamento") {
      if (!isNumero(q.numero) || !isCodice(q.codOrigine) || !isTimestamp(q.timestamp))
        return send(res, 400, { error: "Parametri treno non validi." });
      const r = await vt(`andamentoTreno/${q.codOrigine}/${q.numero}/${q.timestamp}`);
      let data;
      try {
        data = JSON.parse(r.body);
      } catch {
        return send(res, 502, { error: "Viaggiatreno non ha restituito dati per questo treno." });
      }
      if (!data || !Array.isArray(data.fermate) || data.fermate.length === 0)
        return send(res, 404, { error: "Nessun dato di circolazione per questo treno." });
      return send(res, 200, { treno: data });
    }

    if (action === "stazione") {
      const nome = (q.nome || "").trim().toUpperCase();
      if (!/^[A-ZÀ-Ù' .]{2,40}$/.test(nome))
        return send(res, 400, { error: "Nome stazione non valido." });
      const r = await vt(`autocompletaStazione/${encodeURIComponent(nome)}`);
      const stazioni = r.body
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const [nomeSt, codice] = l.split("|");
          return { nome: (nomeSt || "").trim(), codice: (codice || "").trim() };
        })
        .filter((s) => isCodice(s.codice));
      return send(res, 200, { stazioni });
    }

    if (action === "partenze") {
      if (!isCodice(q.codice)) return send(res, 400, { error: "Codice stazione non valido." });
      // Viaggiatreno vuole una data tipo "Wed Dec 09 2026 18:28:56 GMT+0100"
      const now = new Date();
      const dataStr = now
        .toLocaleString("en-US", { timeZone: "Europe/Rome", hour12: false })
        .replace(",", "");
      const d = new Date(dataStr);
      const giorni = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
      const mesi = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const pad = (n) => String(n).padStart(2, "0");
      const fmt = `${giorni[d.getDay()]} ${mesi[d.getMonth()]} ${pad(d.getDate())} ${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} GMT+0100`;
      const r = await vt(`partenze/${q.codice}/${encodeURIComponent(fmt)}`);
      let data;
      try {
        data = JSON.parse(r.body);
      } catch {
        return send(res, 502, { error: "Tabellone partenze non disponibile ora." });
      }
      if (!Array.isArray(data)) return send(res, 502, { error: "Tabellone partenze non disponibile ora." });
      return send(res, 200, { partenze: data });
    }

    return send(res, 400, { error: "Azione non riconosciuta." });
  } catch (e) {
    return send(res, 502, {
      error: "Il servizio orari Viaggiatreno non risponde. Riprova tra poco.",
    });
  }
}
