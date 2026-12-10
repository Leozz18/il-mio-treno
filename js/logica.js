// Logica pura del sito: niente DOM, niente rete.
// Sta in un modulo a parte così si può testare con node --test
// usando risposte Viaggiatreno salvate (vedi tests/).

export const titolo = (s) =>
  (s || "").toLowerCase().replace(/(^|[\s.'])\S/g, (c) => c.toUpperCase());

// Una fermata è soppressa se Viaggiatreno la elenca in fermateSoppresse
// (oggetti con id/stazione, o semplici stringhe) o la marca sulla fermata.
export function fermataSoppressa(f, soppresse) {
  if (!f) return false;
  if (f.soppressa === true || f.tipoFermata === "S") return true;
  if (!Array.isArray(soppresse)) return false;
  return soppresse.some((s) => {
    if (typeof s === "string") return s === f.id || s === f.stazione;
    return (s?.id && s.id === f.id) || (s?.stazione && s.stazione === f.stazione);
  });
}

// Rilevata = il treno è stato visto in quella stazione (arrivo o partenza).
export const fermataRilevata = (f) => Boolean(f?.arrivoReale || f?.partenzaReale);

// Partita = il treno ha lasciato la stazione. Il solo arrivoReale NON basta:
// a Venezia Mestre, col treno ancora al binario, la fermata non è passata.
// Per l'ultima fermata (capolinea) basta l'arrivo.
export function fermataPartita(f, { ultima = false } = {}) {
  if (!f) return false;
  if (f.partenzaReale) return true;
  return ultima && Boolean(f.arrivoReale);
}

// Indice della prossima fermata utile (quella in cui il treno è ora o
// arriverà). Non si ferma al primo rilevamento mancante: parte dall'ultima
// fermata rilevata (o dall'ultimo rilevamento dichiarato da Viaggiatreno)
// e salta fermate soppresse e già lasciate. Così un buco nei rilevamenti
// non blocca l'avviso di discesa.
export function indiceProssima(fermate, meta = {}) {
  if (!Array.isArray(fermate) || !fermate.length) return 0;
  const ultima = fermate.length - 1;
  if (meta.arrivato) return ultima;
  const soppresse = meta.fermateSoppresse;

  let ultimoRilevato = -1;
  fermate.forEach((f, i) => {
    if (fermataRilevata(f)) ultimoRilevato = i;
  });
  // Ultimo rilevamento dichiarato anche senza orari reali sulle fermate.
  const nomeRilev = (meta.stazioneUltimoRilevamento || "").trim();
  if (nomeRilev && nomeRilev !== "--") {
    const i = fermate.findIndex((f) => f.stazione === nomeRilev);
    if (i > ultimoRilevato) ultimoRilevato = i;
  }

  // Da dove cercare: se l'ultima rilevata è stata lasciata, si parte dopo;
  // se il treno è ancora lì (arrivato, non partito) la prossima è lei.
  let da = 0;
  if (ultimoRilevato >= 0) {
    const f = fermate[ultimoRilevato];
    const lasciata =
      fermataPartita(f, { ultima: ultimoRilevato === ultima }) ||
      (meta.inStazione === false && !f.arrivoReale && !f.partenzaReale);
    da = lasciata ? ultimoRilevato + 1 : ultimoRilevato;
  }

  for (let i = da; i < fermate.length; i++) {
    const f = fermate[i];
    if (fermataSoppressa(f, soppresse)) continue;
    if (fermataPartita(f, { ultima: i === ultima })) continue;
    return i;
  }
  return ultima;
}

// Binario di salita: Viaggiatreno distingue programmato ed effettivo.
// Solo programmato = da confermare, non "non ancora assegnato".
export function statoBinario(f) {
  const effettivo = f?.binarioEffettivoPartenzaDescrizione || null;
  const programmato = f?.binarioProgrammatoPartenzaDescrizione || null;
  if (effettivo) return { numero: effettivo, tipo: "effettivo", programmato };
  if (programmato) return { numero: programmato, tipo: "programmato", programmato };
  return { numero: "–", tipo: "assente", programmato: null };
}

// Distanza in metri tra due coordinate {lat, lon} (formula dell'emisenoverso).
export function distanzaMetri(a, b) {
  const R = 6371000;
  const rad = (g) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function fmtDistanza(m) {
  if (m < 950) return `circa ${Math.max(50, Math.round(m / 50) * 50)} m`;
  return `circa ${(m / 1000).toLocaleString("it-IT", { maximumFractionDigits: 1 })} km`;
}

// Data nel formato che vuole l'endpoint partenze di Viaggiatreno,
// es. "Thu Dec 10 2026 12:45:00 GMT+0100". Fuso Europe/Rome vero:
// d'estate l'offset diventa GMT+0200 (ora legale), niente valori fissi.
export function dataViaggiatreno(now = new Date()) {
  const parti = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Rome",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
      hourCycle: "h23", timeZoneName: "longOffset",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value])
  );
  const giorni = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const mesi = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const dow = new Date(Date.UTC(+parti.year, +parti.month - 1, +parti.day)).getUTCDay();
  // "GMT+01:00" -> "GMT+0100"; "GMT" (offset zero) -> "GMT+0000"
  const offset = (parti.timeZoneName || "GMT").replace(":", "");
  const gmt = offset === "GMT" ? "GMT+0000" : offset;
  return `${giorni[dow]} ${mesi[+parti.month - 1]} ${parti.day} ${parti.year} ${parti.hour}:${parti.minute}:${parti.second} ${gmt}`;
}

// ---------- Avanzamento continuo tra una fermata e l'altra ----------
// La linea delle fermate non deve colorarsi solo a scatti, fermata dopo
// fermata: tra la fermata lasciata e la prossima la posizione viene
// interpolata nel tempo (partenza reale, arrivo previsto/programmato,
// ritardo noto) e, se c'è un GPS affidabile, raffinata con la posizione
// reale proiettata sul tratto. Il risultato è una posizione in "unità
// fermata": 2.5 = a metà strada tra la fermata 2 e la 3.

const clamp01 = (x) => Math.min(1, Math.max(0, x));

// Arrivo previsto di una fermata: "effettiva" di Viaggiatreno se c'è,
// altrimenti orario programmato spostato del ritardo noto.
function arrivoPrevisto(f, ritardoMs) {
  if (f?.effettiva) return f.effettiva;
  if (f?.arrivo_teorico) return f.arrivo_teorico + ritardoMs;
  if (f?.partenza_teorica) return f.partenza_teorica + ritardoMs;
  return null;
}
function partenzaPrevista(f, ritardoMs) {
  if (f?.partenzaReale) return f.partenzaReale;
  if (f?.partenza_teorica) return f.partenza_teorica + ritardoMs;
  return arrivoPrevisto(f, ritardoMs);
}

// Proiezione di una posizione GPS sul segmento tra due stazioni:
// frazione 0..1 lungo il tratto, o null se il punto è troppo lontano
// dalla linea (utente non sul treno, GPS sballato, coordinate assenti).
export function frazioneGpsSulTratto(posizione, a, b, { maxDistanzaMetri = 2000 } = {}) {
  if (!posizione || !a || !b) return null;
  // Coordinate locali in metri attorno ad a (approssimazione piatta,
  // più che sufficiente per tratti tra stazioni vicine).
  const rad = Math.PI / 180;
  const kx = 111320 * Math.cos(a.lat * rad);
  const ky = 110540;
  const bx = (b.lon - a.lon) * kx;
  const by = (b.lat - a.lat) * ky;
  const px = (posizione.lon - a.lon) * kx;
  const py = (posizione.lat - a.lat) * ky;
  const len2 = bx * bx + by * by;
  if (!len2) return null;
  const t = (px * bx + py * by) / len2;
  if (t < -0.05 || t > 1.05) return null;
  const distLinea = Math.hypot(px - t * bx, py - t * by);
  if (distLinea > maxDistanzaMetri) return null;
  return clamp01(t);
}

// Posizione continua del treno.
// meta: l'oggetto andamentoTreno (arrivato, nonPartito, ritardo,
// fermateSoppresse, stazioneUltimoRilevamento, inStazione).
// gps (facoltativo): { posizione:{lat,lon,precisione,at},
//                       coordinate:{ codiceStazione:{lat,lon} } }
export function avanzamentoContinuo(fermate, meta = {}, now = Date.now(), gps = null) {
  if (!Array.isArray(fermate) || !fermate.length)
    return { posizione: 0, prossima: 0, da: 0, frazione: 0, stato: "non-partito", fonte: "tempo" };
  const ultima = fermate.length - 1;
  const prossima = indiceProssima(fermate, meta);
  const ritardoMs = Math.max(0, meta.ritardo || 0) * 60_000;

  if (meta.arrivato || (prossima === ultima && fermate[ultima].arrivoReale))
    return { posizione: ultima, prossima: ultima, da: ultima, frazione: 1, stato: "arrivato", fonte: "tempo" };

  const fProssima = fermate[prossima];
  // Treno fermo nella stazione della prossima fermata: indicatore sul pallino.
  if (fProssima.arrivoReale && !fProssima.partenzaReale)
    return { posizione: prossima, prossima, da: prossima, frazione: 0, stato: "in-stazione", fonte: "tempo" };

  // Ancora di partenza del tratto: ultima fermata lasciata davvero.
  let da = -1;
  for (let i = prossima - 1; i >= 0; i--) {
    if (fermate[i].partenzaReale) { da = i; break; }
  }
  if (da < 0) {
    // Nessuna partenza rilevata: se il treno non è partito, resta all'origine.
    if (meta.nonPartito || prossima === 0)
      return { posizione: 0, prossima, da: 0, frazione: 0, stato: "non-partito", fonte: "tempo" };
    // Rilevamenti mancanti ma treno in viaggio: ancora teorica alla
    // fermata precedente, orari spostati del ritardo.
    da = Math.max(0, prossima - 1);
  }

  // Punti temporali del tratto, fermate soppresse e senza rilevamento
  // incluse: il treno ci passa comunque, l'indicatore le attraversa
  // all'orario previsto invece di saltarle in un colpo solo.
  const punti = [{ i: da, t: partenzaPrevista(fermate[da], ritardoMs) }];
  for (let i = da + 1; i <= prossima; i++) {
    const t = arrivoPrevisto(fermate[i], ritardoMs);
    if (t) punti.push({ i, t });
  }
  if (punti.length < 2 || !punti[0].t)
    return { posizione: da, prossima, da, frazione: 0, stato: "in-viaggio", fonte: "tempo" };
  // Orari non monotoni (dati sporchi): rendili crescenti.
  for (let k = 1; k < punti.length; k++)
    punti[k].t = Math.max(punti[k].t, punti[k - 1].t + 30_000);

  // Interpolazione temporale a tratti.
  let posizione;
  if (now <= punti[0].t) posizione = da;
  else if (now >= punti.at(-1).t) posizione = prossima; // tetto applicato sotto
  else {
    let k = 0;
    while (k < punti.length - 2 && now > punti[k + 1].t) k++;
    const a = punti[k];
    const b = punti[k + 1];
    posizione = a.i + (b.i - a.i) * clamp01((now - a.t) / (b.t - a.t));
  }
  // Mai sul pallino della prossima prima dell'arrivo rilevato: se l'orario
  // previsto è passato ma Viaggiatreno non ha ancora visto il treno,
  // l'indicatore si ferma appena prima della fermata.
  posizione = Math.min(posizione, prossima - 0.02);
  posizione = Math.max(posizione, da);
  let fonte = "tempo";

  // Raffinamento GPS: solo posizione fresca e precisa, proiettata sul
  // tratto ancora->prossima, e solo se non contraddice troppo il tempo
  // (altrimenti probabilmente l'utente non è su quel treno).
  const pos = gps?.posizione;
  const coord = gps?.coordinate || {};
  if (
    pos && now - (pos.at || 0) < 30_000 &&
    (pos.precisione == null || pos.precisione <= 150) &&
    coord[fermate[da].id] && coord[fProssima.id]
  ) {
    const tGps = frazioneGpsSulTratto(pos, coord[fermate[da].id], coord[fProssima.id]);
    if (tGps !== null) {
      const posGps = da + (prossima - da) * tGps;
      if (Math.abs(posGps - posizione) <= 0.6) {
        posizione = Math.min(posizione * 0.35 + posGps * 0.65, prossima - 0.02);
        posizione = Math.max(posizione, da);
        fonte = "gps+tempo";
      }
    }
  }

  const frazione = prossima > da ? clamp01((posizione - da) / (prossima - da)) : 0;
  return { posizione, prossima, da, frazione, stato: "in-viaggio", fonte };
}
