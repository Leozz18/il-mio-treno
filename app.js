// Interfaccia del sito. Logica pura in js/logica.js, rete in js/api.js,
// posizione GPS in js/gps.js: qui resta lo stato e il rendering.
import { titolo, fermataPartita, fermataSoppressa, statoBinario, indiceProssima as calcolaProssima, avanzamentoContinuo } from "./js/logica.js";
import { api } from "./js/api.js";
import {
  distanzaMetri, fmtDistanza, chiediPosizione,
  avviaWatchPosizione as avviaWatch, fermaWatchPosizione,
} from "./js/gps.js";
import {
  abituali, salvaAbituali, stazioneAbituale,
  salvaStazioneAbituale, rimuoviStazioneAbituale,
} from "./js/salvataggi.js";

const $ = (id) => document.getElementById(id);
const fmtOra = (ms) =>
  ms ? new Date(ms).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }) : "–";

let treno = null; // dati andamentoTreno
let corsa = null; // {numero, codOrigine, timestamp}
let timer = null;
let aggiornamentoInCorso = false;
let aggiornamentoPendente = null; // preferenze della nuova corsa da caricare appena possibile
let sequenzaAggiornamento = 0;
let binarioPrecedente = null;
let viaggio = false;
let avvisoDueFatto = false;
let overlayFatto = false;
let wakeLock = null;
let fermateDaAnimare = true; // entrata in sequenza solo alla prima apertura del treno
let badgePrecedente = "";
let mancantiPrecedente = "";
// Posizione GPS (resta sul dispositivo, mai inviata a server)
let posizione = null; // {lat, lon, precisione, at}
let coordinateFermate = {}; // codice stazione -> {lat, lon}
let gpsAvvisoVicinoFatto = false;
let gpsUltimoAggiornamento = 0;
// Avanzamento continuo sulla linea delle fermate (posizione in unità fermata)
let posizioneMostrata = null;
let chiaveAvanzamento = "";
let rafAvanzamento = null;
let ultimoFrameAvanzamento = 0;

// Riavvia un'animazione CSS su un elemento
function anima(el, classe) {
  el.classList.remove(classe);
  void el.offsetWidth;
  el.classList.add(classe);
  el.addEventListener("animationend", () => el.classList.remove(classe), { once: true });
}
function setLoading(btn, attivo) {
  if (!btn) return;
  btn.classList.toggle("loading", attivo);
  btn.disabled = attivo;
}

function renderAbituali() {
  const box = $("abituali");
  box.replaceChildren();
  const lista = abituali();
  if (!lista.length) {
    const hint = document.createElement("p");
    hint.className = "muted small";
    hint.textContent = "Nessun treno abituale: cerca un treno e tocca ★ Abituale per salvarlo qui.";
    box.append(hint);
  }
  lista.forEach((a, i) => {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.style.setProperty("--i", Math.min(i, 8));
    const apri = document.createElement("button");
    apri.className = "apri";
    apri.textContent = `${a.numero} · ${titolo(a.salita)} → ${titolo(a.discesa)}`;
    apri.onclick = () => cercaTreno(a.numero, a);
    const x = document.createElement("button");
    x.textContent = "✕";
    x.title = "Rimuovi";
    x.onclick = () => {
      const v = abituali();
      v.splice(i, 1);
      salvaAbituali(v);
      renderAbituali();
    };
    chip.append(apri, x);
    box.append(chip);
  });
}

function errore(msg) {
  const e = $("errore");
  e.textContent = msg || "";
  e.hidden = !msg;
}
function toast(msg, ms = 6000) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.hidden = true), ms);
}

// ---------- Posizione GPS ----------
// La posizione del telefono non lascia mai il dispositivo: le coordinate
// delle stazioni arrivano dal proxy, i calcoli di distanza avvengono qui.
async function caricaCoordinateFermate() {
  if (!treno) return;
  const mancanti = treno.fermate
    .map((f) => f.id)
    .filter((id) => id && !coordinateFermate[id]);
  if (!mancanti.length) return;
  try {
    const { coordinate } = await api({ action: "coordinate", codici: mancanti.join(",") });
    Object.assign(coordinateFermate, coordinate || {});
  } catch {}
}
function fermataPiuVicina() {
  if (!posizione || !treno) return null;
  let migliore = null;
  treno.fermate.forEach((f, i) => {
    const c = coordinateFermate[f.id];
    if (!c) return;
    const d = distanzaMetri(posizione, c);
    if (!migliore || d < migliore.distanza) migliore = { fermata: f, indice: i, distanza: d };
  });
  return migliore;
}
function infoPosizione(el, msg) {
  el.textContent = msg || "";
  el.hidden = !msg;
}

// Pulsante nel dettaglio treno: capisce in che stazione sei e la propone come salita.
async function usaPosizionePerSalita() {
  const btn = $("btn-posizione");
  setLoading(btn, true);
  try {
    posizione = await chiediPosizione();
    await caricaCoordinateFermate();
    const vicina = fermataPiuVicina();
    if (!vicina)
      return infoPosizione(
        $("posizione-info"),
        "Non riesco a confrontare la posizione con le fermate di questo treno. Scegli la stazione a mano."
      );
    const nome = titolo(vicina.fermata.stazione);
    if (vicina.distanza <= 1500 && !viaggio) {
      $("salita").value = vicina.fermata.stazione;
      binarioPrecedente = null;
      $("avviso-binario").hidden = true;
      render();
      infoPosizione(
        $("posizione-info"),
        `📍 Sei a ${nome} (${fmtDistanza(vicina.distanza)} dalla stazione): l'ho impostata come stazione di salita. Puoi cambiarla quando vuoi.`
      );
      toast(`Sei a ${nome}: binario aggiornato.`);
    } else if (vicina.distanza <= 1500) {
      infoPosizione(
        $("posizione-info"),
        `📍 Sei vicino a ${nome} (${fmtDistanza(vicina.distanza)} dalla stazione).`
      );
    } else {
      infoPosizione(
        $("posizione-info"),
        `📍 La fermata di questo treno più vicina a te è ${nome}, a ${fmtDistanza(vicina.distanza)}. La stazione di salita resta quella scelta da te.`
      );
    }
    aggiornaGpsInfo();
  } catch (e) {
    infoPosizione($("posizione-info"), e.message);
  } finally {
    setLoading(btn, false);
  }
}

// Stazione più vicina in assoluto (per il tabellone), senza inviare la posizione:
// si scaricano gli elenchi stazioni con coordinate e si confronta sul telefono.
const elencoRegioniCache = new Map();
async function elencoRegione(regione) {
  if (!elencoRegioniCache.has(regione)) {
    let ultimoErrore;
    for (let tentativo = 0; tentativo < 3; tentativo++) {
      try {
        const { stazioni } = await api({ action: "stazioni", regione });
        elencoRegioniCache.set(regione, stazioni || []);
        break;
      } catch (e) {
        ultimoErrore = e;
        await new Promise((r) => setTimeout(r, 1200));
      }
    }
    if (!elencoRegioniCache.has(regione)) throw ultimoErrore;
  }
  return elencoRegioniCache.get(regione);
}
async function stazionePiuVicina() {
  const principali = await elencoRegione(0);
  const ordinate = principali
    .map((s) => ({ ...s, d: distanzaMetri(posizione, s) }))
    .sort((a, b) => a.d - b.d);
  // Regioni delle stazioni principali più vicine (copre i confini regionali).
  // Nell'elenco principali il campo regione vale sempre 0: va chiesto a parte,
  // e alcuni punti dell'elenco non hanno una regione valida, quindi si prova
  // con le 8 più vicine finché non se ne trovano almeno due.
  const regioni = [];
  for (const s of ordinate.slice(0, 8)) {
    if (regioni.length >= 2) break;
    try {
      const { regione } = await api({ action: "regione", codice: s.c });
      if (Number.isInteger(regione) && regione > 0 && !regioni.includes(regione))
        regioni.push(regione);
    } catch {}
  }
  const elenchi = await Promise.all(regioni.map((r) => elencoRegione(r).catch(() => [])));
  const tutte = new Map();
  [...principali, ...elenchi.flat()].forEach((s) => tutte.set(s.c, s));
  let migliore = null;
  for (const s of tutte.values()) {
    const d = distanzaMetri(posizione, s);
    if (!migliore || d < migliore.distanza) migliore = { stazione: s, distanza: d };
  }
  return migliore;
}

// Durante la modalità viaggio segue la posizione e rafforza l'avviso di discesa.
function aggiornaGpsInfo() {
  const el = $("gps-info");
  if (!posizione || !treno) return infoPosizione(el, "");
  const vicina = fermataPiuVicina();
  const discesa = $("discesa").value;
  const fDiscesa = treno.fermate.find((f) => f.stazione === discesa);
  const cDiscesa = fDiscesa && coordinateFermate[fDiscesa.id];
  if (!vicina && !cDiscesa) return infoPosizione(el, "");
  const parti = [];
  if (vicina)
    parti.push(
      vicina.distanza <= 600
        ? `📍 Sei a ${titolo(vicina.fermata.stazione)}`
        : `📍 Fermata più vicina: ${titolo(vicina.fermata.stazione)} (${fmtDistanza(vicina.distanza)})`
    );
  let distDiscesa = null;
  if (cDiscesa) {
    distDiscesa = distanzaMetri(posizione, cDiscesa);
    if (fDiscesa.stazione !== vicina?.fermata.stazione || distDiscesa > 600)
      parti.push(`mancano ${fmtDistanza(distDiscesa)} a ${titolo(discesa)}`);
  }
  if (posizione.precisione && posizione.precisione > 1000)
    parti.push("posizione GPS poco precisa");
  infoPosizione(el, parti.join(" · "));

  if (!viaggio || distDiscesa === null) return;
  const idxD = treno.fermate.findIndex((f) => f.stazione === discesa);
  const mancanti = idxD - indiceProssima();
  if (mancanti < 0 || treno.arrivato) return;
  if (distDiscesa <= 3000 && distDiscesa > 900 && !gpsAvvisoVicinoFatto) {
    gpsAvvisoVicinoFatto = true;
    toast(`Ti stai avvicinando a ${titolo(discesa)}: mancano ${fmtDistanza(distDiscesa)}.`);
    navigator.vibrate?.([150, 80, 150]);
  }
  if (distDiscesa <= 900 && !overlayFatto) {
    overlayFatto = true;
    $("overlay-stazione").textContent = titolo(discesa);
    $("overlay-scendi").hidden = false;
    navigator.vibrate?.([400, 150, 400, 150, 600]);
  }
}
function avviaWatchPosizione() {
  avviaWatch((pos) => {
    posizione = pos;
    aggiornaAvanzamento();
    if (Date.now() - gpsUltimoAggiornamento < 4000) return;
    gpsUltimoAggiornamento = Date.now();
    aggiornaGpsInfo();
  });
}

function nascondiSceltaCorsa() {
  const box = $("scelta-corsa");
  box.replaceChildren();
  box.hidden = true;
}
function mostraSceltaCorsa(corse, preferenze) {
  const box = $("scelta-corsa");
  box.replaceChildren();
  const testo = document.createElement("p");
  testo.className = "muted small";
  testo.textContent = "Ci sono più corse con questo numero oggi: quale stai prendendo?";
  box.append(testo);
  corse.forEach((c) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "scelta-corsa-btn";
    b.textContent = c.label || `${c.numero} da ${c.codOrigine}`;
    b.onclick = async () => {
      nascondiSceltaCorsa();
      try { await avviaCorsa(c, preferenze); } catch (e) { errore(e.message); }
    };
    box.append(b);
  });
  box.hidden = false;
}
async function avviaCorsa(c, preferenze) {
  corsa = c;
  binarioPrecedente = null;
  fermateDaAnimare = true;
  badgePrecedente = "";
  mancantiPrecedente = "";
  avvisoDueFatto = false;
  overlayFatto = false;
  gpsAvvisoVicinoFatto = false;
  posizioneMostrata = null;
  chiaveAvanzamento = "";
  // Il timer parte subito, prima della prima richiesta: se quella si
  // appende sulla rete mobile, l'aggiornamento automatico deve comunque
  // esserci (prima veniva creato solo dopo, e poteva non partire mai).
  clearInterval(timer);
  timer = setInterval(() => aggiorna(), 30_000);
  await aggiorna(preferenze ?? {});
}

async function cercaTreno(numero, preferenze) {
  errore("");
  numero = String(numero || "").trim();
  if (!/^\d{1,6}$/.test(numero)) return errore("Inserisci un numero di treno valido.");
  $("numero").value = numero;
  const btnCerca = document.querySelector("#form-treno button[type=submit]");
  setLoading(btnCerca, true);
  try {
    const { corse: grezze } = await api({ action: "cerca", numero });
    // Stesso numero, più corse (origini/date diverse): sceglie l'utente.
    const corse = [...new Map(grezze.map((c) => [`${c.codOrigine}-${c.timestamp}`, c])).values()];
    if (!corse.length)
      return errore(`Nessuna corsa trovata oggi per il treno ${numero}. Controlla il numero.`);
    if (corse.length > 1) return mostraSceltaCorsa(corse, preferenze);
    nascondiSceltaCorsa();
    await avviaCorsa(corse[0], preferenze);
  } catch (e) {
    errore(e.message);
  } finally {
    setLoading(btnCerca, false);
  }
}

async function aggiorna(preferenze) {
  // Una richiesta alla volta: timer, pulsante "aggiorna ora" e ritorno in
  // primo piano non devono accavallarsi, e una risposta vecchia arrivata
  // in ritardo non deve sovrascrivere dati più nuovi.
  if (!corsa) return;
  if (aggiornamentoInCorso) {
    // Cambio corsa mentre la richiesta precedente è ancora in volo: la
    // nuova corsa va caricata appena quella finisce, non tra 30 secondi.
    if (preferenze) aggiornamentoPendente = { preferenze };
    return;
  }
  aggiornamentoInCorso = true;
  const sequenza = ++sequenzaAggiornamento;
  const corsaCorrente = corsa;
  try {
    const { treno: t } = await api({
      action: "andamento",
      numero: corsaCorrente.numero,
      codOrigine: corsaCorrente.codOrigine,
      timestamp: corsaCorrente.timestamp,
    });
    if (sequenza !== sequenzaAggiornamento || corsa !== corsaCorrente) return;
    treno = t;
    render(preferenze);
    errore("");
    if (viaggio || posizione) caricaCoordinateFermate().then(aggiornaGpsInfo);
  } catch (e) {
    if (corsa === corsaCorrente)
      errore(e.message + " Riprovo automaticamente tra 30 secondi.");
  } finally {
    aggiornamentoInCorso = false;
    if (aggiornamentoPendente) {
      const { preferenze: pendenti } = aggiornamentoPendente;
      aggiornamentoPendente = null;
      aggiorna(pendenti);
    }
  }
}

const soppressa = (f) => fermataSoppressa(f, treno?.fermateSoppresse);
function indiceProssima() {
  return calcolaProssima(treno.fermate, treno);
}

function render(preferenze) {
  const t = treno;
  $("dettaglio").hidden = false;
  $("treno-nome").textContent = (t.compNumeroTreno || `Treno ${t.numeroTreno}`).trim();
  $("treno-tratta").textContent = `${titolo(t.origine)} → ${titolo(t.destinazione)}`;

  const rit = t.ritardo ?? 0;
  const badge = $("ritardo");
  badge.textContent = rit <= 0 ? "In orario" : `Ritardo ${rit} min`;
  badge.className = "badge " + (rit <= 2 ? "ok" : rit <= 10 ? "warn" : "bad");
  if (badgePrecedente && badge.textContent !== badgePrecedente) anima(badge, "pop");
  badgePrecedente = badge.textContent;

  // Select salita/discesa (mantieni la scelta dell'utente tra un refresh e l'altro)
  const salitaSel = $("salita");
  const discesaSel = $("discesa");
  const salitaVal = preferenze?.salita || salitaSel.value;
  const discesaVal = preferenze?.discesa || discesaSel.value;
  const opzioni = () =>
    t.fermate.map((f) => {
      const o = document.createElement("option");
      o.value = f.stazione;
      o.textContent = titolo(f.stazione) + (soppressa(f) ? " (soppressa)" : "");
      return o;
    });
  salitaSel.replaceChildren(...opzioni());
  discesaSel.replaceChildren(...opzioni());
  const prossima = indiceProssima();
  salitaSel.value =
    t.fermate.some((f) => f.stazione === salitaVal) && salitaVal
      ? salitaVal
      : t.fermate[Math.max(0, prossima - 0)]?.stazione;
  // Default discesa: ultima fermata, o quella preferita se dopo la salita
  const idxSalita = t.fermate.findIndex((f) => f.stazione === salitaSel.value);
  const idxDiscesaPref = t.fermate.findIndex((f) => f.stazione === discesaVal);
  discesaSel.value =
    idxDiscesaPref > idxSalita ? discesaVal : t.fermate[t.fermate.length - 1].stazione;

  renderBinario();
  renderFermate();
  renderViaggio();
  $("aggiornato").textContent = new Date().toLocaleTimeString("it-IT", {
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const ultimo = t.stazioneUltimoRilevamento
    ? `Ultimo rilevamento: ${titolo(t.stazioneUltimoRilevamento)} alle ${t.compOraUltimoRilevamento || ""}.`
    : "";
  $("stato").textContent = t.arrivato
    ? "Treno arrivato a destinazione."
    : t.nonPartito
      ? "Treno non ancora partito: gli orari sono quelli programmati."
      : ultimo;
}

function renderBinario() {
  const f = treno.fermate.find((x) => x.stazione === $("salita").value) || treno.fermate[0];
  const { numero: bin, tipo, programmato: prog } = statoBinario(f);
  const elBinario = $("binario");
  const avviso = $("avviso-binario");
  // Avviso solo quando il binario effettivo cambia rispetto a prima.
  if (binarioPrecedente && tipo === "effettivo" && bin !== binarioPrecedente.numero) {
    avviso.textContent = `⚠ Binario cambiato: da ${binarioPrecedente.numero} a ${bin}!`;
    avviso.hidden = false;
    anima(elBinario, "cambiato");
    navigator.vibrate?.([200, 100, 200]);
  } else if (elBinario.textContent !== bin) {
    anima(elBinario, "pop");
  }
  elBinario.textContent = bin;
  elBinario.classList.toggle("programmato", tipo !== "effettivo");
  $("binario-label").textContent =
    tipo === "programmato" ? "Binario programmato, da confermare" : "Binario";
  if (bin !== "–") binarioPrecedente = { numero: bin, tipo };
  // "Partito" solo con partenzaReale: col solo arrivo il treno è in stazione.
  $("binario-nota").textContent = soppressa(f)
    ? `⚠ Fermata di ${titolo(f.stazione)} soppressa per questo treno.`
    : f.partenzaReale
      ? `Partito da ${titolo(f.stazione)} alle ${fmtOra(f.partenzaReale)}`
      : f.arrivoReale
        ? `In stazione a ${titolo(f.stazione)} · arrivato alle ${fmtOra(f.arrivoReale)} · partenza ${fmtOra(f.partenza_teorica)}`
        : tipo === "effettivo"
          ? prog && prog !== bin
            ? `A ${titolo(f.stazione)} · programmato ${prog}, ora ${bin} · può ancora cambiare`
            : `A ${titolo(f.stazione)} · partenza ${fmtOra(f.partenza_teorica)} · può ancora cambiare`
          : tipo === "programmato"
            ? `A ${titolo(f.stazione)} · partenza ${fmtOra(f.partenza_teorica)}`
            : `A ${titolo(f.stazione)} · binario non ancora assegnato`;
}

function renderFermate() {
  const prossima = indiceProssima();
  const discesa = $("discesa").value;
  const lista = $("fermate");
  lista.classList.toggle("entra", fermateDaAnimare);
  // Dati esterni solo via textContent, mai innerHTML.
  lista.replaceChildren(
    ...treno.fermate.map((f, i) => {
      const li = document.createElement("li");
      li.style.setProperty("--i", Math.min(i, 14));
      if (i < prossima || fermataPartita(f, { ultima: i === treno.fermate.length - 1 }))
        li.classList.add("passata");
      if (soppressa(f)) li.classList.add("soppressa");
      if (i === prossima && !treno.arrivato) li.classList.add("prossima");
      if (f.stazione === discesa) li.classList.add("discesa");
      const nome = document.createElement("span");
      const bin = f.binarioEffettivoPartenzaDescrizione || f.binarioEffettivoArrivoDescrizione;
      nome.textContent =
        titolo(f.stazione) + (bin ? ` · bin. ${bin}` : "") + (soppressa(f) ? " · soppressa" : "");
      const orari = document.createElement("span");
      orari.className = "orari";
      const reale = f.arrivoReale || f.partenzaReale;
      const teorica = f.arrivo_teorico || f.partenza_teorica;
      const prevista = f.effettiva && f.effettiva !== teorica ? f.effettiva : null;
      const span = (classe, testo) => {
        const el = document.createElement("span");
        if (classe) el.className = classe;
        el.textContent = testo;
        return el;
      };
      if (reale) orari.append(span("reale", fmtOra(reale)));
      else if (prevista) orari.append(span("prog", fmtOra(teorica)), span("reale", fmtOra(prevista)));
      else orari.append(span("", fmtOra(teorica)));
      li.append(nome, orari);
      return li;
    })
  );
  const punto = document.createElement("div");
  punto.className = "treno-punto";
  punto.id = "treno-punto";
  punto.hidden = true;
  lista.append(punto);
  fermateDaAnimare = false;
  aggiornaAvanzamento();
  avviaLoopAvanzamento();
}

// Avanzamento continuo: la linea si colora e il punto si muove anche
// tra una fermata e l'altra, interpolando nel tempo (e col GPS in
// modalità viaggio). Vedi avanzamentoContinuo in js/logica.js.
function aggiornaAvanzamento() {
  if (!treno) return;
  const lista = $("fermate");
  const righe = lista.querySelectorAll("li");
  if (!righe.length) return;
  const gps = posizione
    ? { posizione, coordinate: coordinateFermate }
    : null;
  const { posizione: target, stato } = avanzamentoContinuo(
    treno.fermate, treno, Date.now(), gps
  );
  // Smoothing: l'indicatore insegue la stima senza saltare e senza
  // tornare indietro in modo evidente; si riallinea di colpo solo a
  // nuova corsa o correzione grossa dei dati.
  const chiave = `${corsa?.numero}-${corsa?.timestamp}`;
  if (
    posizioneMostrata === null ||
    chiave !== chiaveAvanzamento ||
    Math.abs(target - posizioneMostrata) > 1.5
  ) {
    posizioneMostrata = target;
  } else if (target > posizioneMostrata) {
    posizioneMostrata += (target - posizioneMostrata) * 0.35;
    if (target - posizioneMostrata < 0.002) posizioneMostrata = target;
  }
  chiaveAvanzamento = chiave;
  const p = posizioneMostrata;
  righe.forEach((li, i) => {
    // Il tratto disegnato nella riga i va dal pallino precedente a
    // quello successivo; prima e ultima riga ne disegnano metà.
    const inizio = i === 0 ? 0.5 : 0;
    const fine = i === righe.length - 1 ? 0.5 : 1;
    const fill = Math.min(1, Math.max(0, (p - (i - 0.5 + inizio)) / (fine - inizio)));
    li.style.setProperty("--fill", `${(fill * 100).toFixed(1)}%`);
  });
  const punto = $("treno-punto");
  if (punto) {
    const visibile = stato === "in-viaggio" || stato === "in-stazione";
    punto.hidden = !visibile;
    if (visibile) {
      const i = Math.min(Math.floor(p), righe.length - 1);
      const j = Math.min(i + 1, righe.length - 1);
      const centro = (r) => r.offsetTop + r.offsetHeight / 2;
      const top = centro(righe[i]) + (centro(righe[j]) - centro(righe[i])) * (p - i);
      punto.style.top = `${top}px`;
    }
  }
}
function avviaLoopAvanzamento() {
  if (rafAvanzamento !== null) return;
  const passo = (t) => {
    rafAvanzamento = null;
    if (!treno || $("dettaglio").hidden || document.visibilityState !== "visible") return;
    // Fluido ma leggero: ~8 aggiornamenti al secondo; con
    // prefers-reduced-motion aggiornamento discreto ogni 5 secondi.
    const ridotto = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (t - ultimoFrameAvanzamento >= (ridotto ? 5000 : 120)) {
      ultimoFrameAvanzamento = t;
      aggiornaAvanzamento();
    }
    if (!treno.arrivato) rafAvanzamento = requestAnimationFrame(passo);
  };
  rafAvanzamento = requestAnimationFrame(passo);
}

function renderViaggio() {
  const discesa = $("discesa").value;
  const idxD = treno.fermate.findIndex((f) => f.stazione === discesa);
  const prossima = indiceProssima();
  const mancanti = idxD - prossima; // 0 = la prossima è la discesa
  const el = $("mancanti");
  if (soppressa(treno.fermate[idxD]))
    el.textContent = `⚠ La fermata di ${titolo(discesa)} è soppressa per questo treno: scegli un'altra fermata per scendere.`;
  else if (treno.arrivato) el.textContent = "Sei arrivato.";
  else if (mancanti < 0) el.textContent = `La fermata di ${titolo(discesa)} è già passata.`;
  else if (mancanti === 0) el.textContent = `Prossima fermata: ${titolo(discesa)}. Preparati a scendere!`;
  else
    el.textContent = `${mancanti + 1} fermate a ${titolo(discesa)} · prossima: ${titolo(treno.fermate[prossima].stazione)}`;

  if (mancantiPrecedente && el.textContent !== mancantiPrecedente) anima(el, "pop");
  mancantiPrecedente = el.textContent;
  if (!viaggio || soppressa(treno.fermate[idxD])) return;
  if (mancanti === 1 && !avvisoDueFatto) {
    avvisoDueFatto = true;
    toast(`Tra due fermate scendi a ${titolo(discesa)}. Inizia a prepararti.`);
    navigator.vibrate?.([150, 80, 150]);
  }
  if (mancanti === 0 && !overlayFatto) {
    overlayFatto = true;
    $("overlay-stazione").textContent = titolo(discesa);
    $("overlay-scendi").hidden = false;
    navigator.vibrate?.([400, 150, 400, 150, 600]);
  }
}

async function richiediWakeLock() {
  try {
    wakeLock = await navigator.wakeLock?.request("screen");
    wakeLock?.addEventListener?.("release", () => { wakeLock = null; });
  } catch {}
}
// In secondo piano il browser rallenta o sospende i timer, e il wake lock
// si perde quando si cambia app. Al ritorno in primo piano aggiorniamo
// subito i dati della corsa aperta (anche fuori dalla modalità viaggio:
// in stazione si guarda il binario senza viaggio attivo) e, se serve,
// richiediamo il wake lock.
function alRitornoInPrimoPiano() {
  if (document.visibilityState !== "visible") return;
  if (viaggio) richiediWakeLock();
  aggiorna();
  avviaLoopAvanzamento();
}
document.addEventListener("visibilitychange", alRitornoInPrimoPiano);
window.addEventListener("pageshow", alRitornoInPrimoPiano);
window.addEventListener("focus", alRitornoInPrimoPiano);

// Eventi
$("form-treno").addEventListener("submit", (e) => {
  e.preventDefault();
  cercaTreno($("numero").value);
});
$("salita").addEventListener("change", () => { binarioPrecedente = null; $("avviso-binario").hidden = true; render(); });
$("discesa").addEventListener("change", () => { avvisoDueFatto = false; overlayFatto = false; gpsAvvisoVicinoFatto = false; render(); aggiornaGpsInfo(); });
$("btn-posizione").addEventListener("click", usaPosizionePerSalita);
$("btn-refresh").addEventListener("click", () => aggiorna());
$("btn-abituale").addEventListener("click", () => {
  if (!corsa) return;
  const nuovo = { numero: corsa.numero, salita: $("salita").value, discesa: $("discesa").value };
  const v = abituali().filter(
    (a) => !(a.numero === nuovo.numero && a.salita === nuovo.salita && a.discesa === nuovo.discesa)
  );
  v.unshift(nuovo);
  salvaAbituali(v);
  renderAbituali();
  toast("Salvato tra i treni abituali.");
});
$("btn-viaggio").addEventListener("click", async () => {
  viaggio = !viaggio;
  $("btn-viaggio").textContent = viaggio ? "Ferma modalità viaggio" : "Modalità viaggio";
  $("btn-viaggio").classList.toggle("attivo", viaggio);
  if (viaggio) {
    avvisoDueFatto = false;
    overlayFatto = false;
    gpsAvvisoVicinoFatto = false;
    await richiediWakeLock();
    toast("Modalità viaggio attiva: ti avviso prima della tua fermata. Tieni l'app aperta.");
    renderViaggio();
    // La posizione GPS rafforza l'avviso di discesa; se il permesso manca,
    // restano comunque gli avvisi basati sui dati Viaggiatreno.
    chiediPosizione()
      .then(async (pos) => {
        posizione = pos;
        await caricaCoordinateFermate();
        avviaWatchPosizione();
        aggiornaGpsInfo();
      })
      .catch((e) => infoPosizione($("gps-info"), e.message));
  } else {
    fermaWatchPosizione();
    infoPosizione($("gps-info"), "");
    try { await wakeLock?.release(); } catch {}
    wakeLock = null;
  }
});
$("overlay-ok").addEventListener("click", () => ($("overlay-scendi").hidden = true));

// Tabellone partenze
let stazioniCache = [];
let stazioneCorrente = null; // {codice, nome} dell'ultimo tabellone caricato

function renderStazioneAbituale() {
  const box = $("stazione-abituale");
  box.replaceChildren();
  const abituale = stazioneAbituale();
  const corrente = stazioneCorrente;
  const stessa = abituale && corrente && abituale.codice === corrente.codice;
  if (stessa) {
    const stato = document.createElement("span");
    stato.className = "stato";
    stato.textContent = `★ Stazione abituale: ${titolo(abituale.nome)}`;
    const rimuovi = document.createElement("button");
    rimuovi.className = "rimuovi";
    rimuovi.textContent = "Rimuovi";
    rimuovi.onclick = () => {
      rimuoviStazioneAbituale();
      renderStazioneAbituale();
      toast("Stazione abituale rimossa.");
    };
    box.append(stato, rimuovi);
  } else if (corrente) {
    const salva = document.createElement("button");
    salva.textContent = abituale
      ? `★ Salva ${titolo(corrente.nome)} come abituale (sostituisce ${titolo(abituale.nome)})`
      : `★ Salva ${titolo(corrente.nome)} come stazione abituale`;
    salva.onclick = () => {
      salvaStazioneAbituale(corrente);
      renderStazioneAbituale();
      toast(`Stazione abituale salvata: ${titolo(corrente.nome)}. Le sue partenze si caricheranno da sole all'apertura.`);
    };
    box.append(salva);
  } else if (!abituale) {
    const hint = document.createElement("span");
    hint.className = "muted small";
    hint.textContent = "Cerca la tua stazione e salvala come abituale: le partenze si caricheranno da sole all'apertura.";
    box.append(hint);
  }
}
$("stazione").addEventListener("input", async (e) => {
  const nome = e.target.value.trim();
  if (nome.length < 3) return;
  try {
    const { stazioni } = await api({ action: "stazione", nome });
    stazioniCache = stazioni;
    $("stazioni-list").replaceChildren(
      ...stazioni.map((s) => {
        const o = document.createElement("option");
        o.value = titolo(s.nome);
        return o;
      })
    );
  } catch {}
});
async function caricaPartenze(st) {
  const { partenze } = await api({ action: "partenze", codice: st.codice });
  stazioneCorrente = { codice: st.codice, nome: st.nome };
  renderStazioneAbituale();
  const box = $("partenze");
  box.replaceChildren();
  if (!partenze.length) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "Nessuna partenza nelle prossime ore.";
    box.append(p);
    return;
  }
  partenze.slice(0, 20).forEach((p, i) => {
    const b = document.createElement("button");
    b.className = "partenza";
    b.style.setProperty("--i", Math.min(i, 14));
    const rit = p.ritardo > 0 ? ` · +${p.ritardo} min` : "";
    const bin = p.binarioEffettivoPartenzaDescrizione || p.binarioProgrammatoPartenzaDescrizione || "–";
    const info = document.createElement("span");
    const ora = document.createElement("strong");
    ora.textContent = p.compOrarioPartenza || "";
    info.append(ora, document.createTextNode(
      ` ${(p.compNumeroTreno || "").trim()} → ${titolo(p.destinazione)}${rit}`
    ));
    const binEl = document.createElement("span");
    binEl.className = "bin";
    binEl.textContent = bin;
    b.append(info, binEl);
    b.onclick = () => {
      cercaTreno(String(p.numeroTreno));
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
    box.append(b);
  });
}
$("form-stazione").addEventListener("submit", async (e) => {
  e.preventDefault();
  errore("");
  const nome = $("stazione").value.trim().toUpperCase();
  const btnTabellone = document.querySelector("#form-stazione button[type=submit]");
  setLoading(btnTabellone, true);
  try {
    let st = stazioniCache.find((s) => s.nome === nome);
    if (!st) {
      const { stazioni } = await api({ action: "stazione", nome });
      st = stazioni[0];
    }
    if (!st) return errore("Stazione non trovata. Controlla il nome.");
    await caricaPartenze(st);
  } catch (err) {
    errore(err.message);
  } finally {
    setLoading(btnTabellone, false);
  }
});
$("btn-vicina").addEventListener("click", async () => {
  errore("");
  const btn = $("btn-vicina");
  setLoading(btn, true);
  try {
    posizione = await chiediPosizione();
    const vicina = await stazionePiuVicina();
    if (!vicina) return infoPosizione($("vicina-info"), "Nessuna stazione trovata vicino a te.");
    const nome = titolo(vicina.stazione.n);
    $("stazione").value = nome;
    infoPosizione(
      $("vicina-info"),
      `📍 La stazione più vicina a te è ${nome}, a ${fmtDistanza(vicina.distanza)}. Ecco le sue partenze:`
    );
    await caricaPartenze({ codice: vicina.stazione.c, nome: vicina.stazione.n });
  } catch (e) {
    infoPosizione($("vicina-info"), e.message);
  } finally {
    setLoading(btn, false);
  }
});

renderAbituali();
renderStazioneAbituale();
// Se c'è una stazione abituale, il tabellone parte già con le sue partenze.
// La posizione resta un'azione esplicita col suo pulsante, mai automatica.
const abitualeIniziale = stazioneAbituale();
if (abitualeIniziale) {
  $("stazione").value = titolo(abitualeIniziale.nome);
  caricaPartenze(abitualeIniziale).catch((e) =>
    infoPosizione(
      $("vicina-info"),
      `Non sono riuscito a caricare le partenze di ${titolo(abitualeIniziale.nome)}: ${e.message} Tocca Tabellone per riprovare.`
    )
  );
}
// Nota privacy nel footer
$("btn-privacy").addEventListener("click", () => { $("privacy").hidden = false; });
$("privacy-chiudi").addEventListener("click", () => { $("privacy").hidden = true; });
$("privacy").addEventListener("click", (e) => { if (e.target === $("privacy")) $("privacy").hidden = true; });

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
