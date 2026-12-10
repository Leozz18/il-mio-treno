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
