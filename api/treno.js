// Proxy verso le API pubbliche Viaggiatreno (Trenitalia/RFI).
// Serve a evitare i blocchi CORS del browser e a normalizzare le risposte.
// Endpoint verificati il 9 dicembre 2026:
//   cercaNumeroTrenoTrenoAutocomplete/{numero}
//   andamentoTreno/{codOrigine}/{numero}/{timestamp}
//   autocompletaStazione/{nome}
//   partenze/{codStazione}/{data}
//   regione/{codStazione} -> codice regione (intero)
//   dettaglioStazione/{codStazione}/{codRegione} -> lat/lon stazione
//   elencoStazioni/{codRegione} -> stazioni della regione con lat/lon
//     (regione 0 = stazioni principali italiane)
// Le coordinate servono al browser per capire, con la posizione GPS del
// telefono (che resta sul dispositivo), qual è la stazione più vicina.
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

function send(res, status, obj, sMaxAge = 20) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  // Cache CDN solo sulle risposte buone: un errore transitorio di
  // Viaggiatreno non deve restare in cache.
  res.setHeader(
    "Cache-Control",
    status === 200
      ? `public, s-maxage=${sMaxAge}, stale-while-revalidate=${sMaxAge * 2}`
      : "no-store"
  );
  res.end(JSON.stringify(obj));
}

// Coordinate stazioni: cambiano praticamente mai, cache lunga in memoria.
const coordCache = new Map(); // codice -> {at, lat, lon, nome}
const COORD_TTL = 24 * 3600_000;
const elencoCache = new Map(); // regione -> {at, stazioni}

function coordValide(lat, lon) {
  return (
    Number.isFinite(lat) && Number.isFinite(lon) &&
    lat > 35 && lat < 48 && lon > 6 && lon < 19
  );
}

async function coordinateStazione(codice) {
  const hit = coordCache.get(codice);
  if (hit && Date.now() - hit.at < COORD_TTL) return hit;
  const rReg = await vt(`regione/${codice}`);
  const reg = parseInt(rReg.body.trim(), 10);
  if (!Number.isInteger(reg) || reg < 0 || reg > 30) return null;
  const r = await vt(`dettaglioStazione/${codice}/${reg}`);
  let data;
  try {
    data = JSON.parse(r.body);
  } catch {
    return null;
  }
  const lat = Number(data?.lat);
  const lon = Number(data?.lon);
  if (!coordValide(lat, lon)) return null;
  const entry = {
    at: Date.now(),
    lat,
    lon,
    nome: data?.localita?.nomeLungo || data?.nomeLungo || "",
  };
  coordCache.set(codice, entry);
  return entry;
}

async function elencoStazioni(regione) {
  const hit = elencoCache.get(regione);
  if (hit && Date.now() - hit.at < COORD_TTL) return hit.stazioni;
  const r = await vt(`elencoStazioni/${regione}`);
  let data;
  try {
    data = JSON.parse(r.body);
  } catch {
    return null;
  }
  if (!Array.isArray(data)) return null;
  const viste = new Set();
  const stazioni = [];
  for (const s of data) {
    const codice = s?.codiceStazione || s?.codStazione;
    const lat = Number(s?.lat);
    const lon = Number(s?.lon);
    if (!/^S\d{4,6}$/.test(codice || "") || viste.has(codice)) continue;
    if (!coordValide(lat, lon)) continue;
    viste.add(codice);
    stazioni.push({
      c: codice,
      n: s?.localita?.nomeLungo || codice,
      lat,
      lon,
      reg: Number.isInteger(s?.codReg) ? s.codReg : regione,
    });
    // Già che ci siamo, alimenta la cache coordinate singole.
    coordCache.set(codice, { at: Date.now(), lat, lon, nome: s?.localita?.nomeLungo || "" });
  }
  if (stazioni.length) elencoCache.set(regione, { at: Date.now(), stazioni });
  return stazioni;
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

    if (action === "coordinate") {
      // Coordinate di una o più stazioni (fermate del treno): codici=S02589,S02581
      const codici = [...new Set((q.codici || "").split(",").map((s) => s.trim()))]
        .filter(isCodice)
        .slice(0, 40);
      if (!codici.length) return send(res, 400, { error: "Codici stazione non validi." });
      const coordinate = {};
      await Promise.all(
        codici.map(async (codice) => {
          try {
            const c = await coordinateStazione(codice);
            if (c) coordinate[codice] = { lat: c.lat, lon: c.lon, nome: c.nome };
          } catch {}
        })
      );
      return send(res, 200, { coordinate }, 3600);
    }

    if (action === "regione") {
      // Codice regione di una stazione (serve a scaricare l'elenco regionale).
      if (!isCodice(q.codice)) return send(res, 400, { error: "Codice stazione non valido." });
      const r = await vt(`regione/${q.codice}`);
      const regione = parseInt(r.body.trim(), 10);
      if (!Number.isInteger(regione) || regione < 0 || regione > 30)
        return send(res, 502, { error: "Regione della stazione non disponibile." });
      return send(res, 200, { regione }, 86400);
    }

    if (action === "stazioni") {
      // Elenco leggero stazioni con coordinate di una regione (0 = principali).
      // Il browser lo usa per trovare la stazione più vicina alla posizione GPS,
      // senza inviare la posizione a nessun server.
      const regione = parseInt(q.regione, 10);
      if (!Number.isInteger(regione) || regione < 0 || regione > 30)
        return send(res, 400, { error: "Regione non valida." });
      const stazioni = await elencoStazioni(regione);
      if (!stazioni) return send(res, 502, { error: "Elenco stazioni non disponibile ora." });
      return send(res, 200, { stazioni }, 86400);
    }

    return send(res, 400, { error: "Azione non riconosciuta." });
  } catch (e) {
    return send(res, 502, {
      error: "Il servizio orari Viaggiatreno non risponde. Riprova tra poco.",
    });
  }
}
