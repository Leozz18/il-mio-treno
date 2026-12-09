"use strict";
const $ = (id) => document.getElementById(id);
const fmtOra = (ms) =>
  ms ? new Date(ms).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }) : "–";
const titolo = (s) =>
  (s || "").toLowerCase().replace(/(^|[\s.'])\S/g, (c) => c.toUpperCase());

let treno = null; // dati andamentoTreno
let corsa = null; // {numero, codOrigine, timestamp}
let timer = null;
let binarioPrecedente = null;
let viaggio = false;
let avvisoDueFatto = false;
let overlayFatto = false;
let wakeLock = null;
let fermateDaAnimare = true; // entrata in sequenza solo alla prima apertura del treno
let badgePrecedente = "";
let mancantiPrecedente = "";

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

const ABITUALI_DEFAULT = [
  { numero: "3665", salita: "SPRESIANO", discesa: "VENEZIA MESTRE" },
  { numero: "3506", salita: "VENEZIA MESTRE", discesa: "PADOVA" },
];
function abituali() {
  try {
    const v = JSON.parse(localStorage.getItem("abituali"));
    if (Array.isArray(v)) return v;
  } catch {}
  return ABITUALI_DEFAULT;
}
function salvaAbituali(v) {
  localStorage.setItem("abituali", JSON.stringify(v));
}
function renderAbituali() {
  const box = $("abituali");
  box.innerHTML = "";
  abituali().forEach((a, i) => {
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

async function api(params) {
  const r = await fetch(`api/treno?${new URLSearchParams(params)}`);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || "Servizio orari non disponibile.");
  return data;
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

async function cercaTreno(numero, preferenze) {
  errore("");
  numero = String(numero || "").trim();
  if (!/^\d{1,6}$/.test(numero)) return errore("Inserisci un numero di treno valido.");
  $("numero").value = numero;
  const btnCerca = document.querySelector("#form-treno button[type=submit]");
  setLoading(btnCerca, true);
  try {
    const { corse } = await api({ action: "cerca", numero });
    if (!corse.length)
      return errore(`Nessuna corsa trovata oggi per il treno ${numero}. Controlla il numero.`);
    corsa = corse[0];
    binarioPrecedente = null;
    fermateDaAnimare = true;
    badgePrecedente = "";
    mancantiPrecedente = "";
    avvisoDueFatto = false;
    overlayFatto = false;
    await aggiorna(preferenze);
    clearInterval(timer);
    timer = setInterval(() => aggiorna(), 30_000);
  } catch (e) {
    errore(e.message);
  } finally {
    setLoading(btnCerca, false);
  }
}

async function aggiorna(preferenze) {
  if (!corsa) return;
  try {
    const { treno: t } = await api({
      action: "andamento",
      numero: corsa.numero,
      codOrigine: corsa.codOrigine,
      timestamp: corsa.timestamp,
    });
    treno = t;
    render(preferenze);
    errore("");
  } catch (e) {
    errore(e.message + " Riprovo automaticamente tra 30 secondi.");
  }
}

function fermataPassata(f) {
  return Boolean(f.partenzaReale || f.arrivoReale);
}
function indiceProssima() {
  const i = treno.fermate.findIndex((f) => !fermataPassata(f));
  return i === -1 ? treno.fermate.length - 1 : i;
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
  const opzioni = t.fermate.map(
    (f) => `<option value="${f.stazione}">${titolo(f.stazione)}</option>`
  ).join("");
  salitaSel.innerHTML = opzioni;
  discesaSel.innerHTML = opzioni;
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
  const eff = f.binarioEffettivoPartenzaDescrizione;
  const prog = f.binarioProgrammatoPartenzaDescrizione;
  const bin = eff || prog || "–";
  const elBinario = $("binario");
  const avviso = $("avviso-binario");
  if (binarioPrecedente && bin !== "–" && bin !== binarioPrecedente) {
    avviso.textContent = `⚠ Binario cambiato: da ${binarioPrecedente} a ${bin}!`;
    avviso.hidden = false;
    anima(elBinario, "cambiato");
    navigator.vibrate?.([200, 100, 200]);
  } else if (elBinario.textContent !== bin) {
    anima(elBinario, "pop");
  }
  elBinario.textContent = bin;
  if (bin !== "–") binarioPrecedente = bin;
  $("binario-nota").textContent = fermataPassata(f)
    ? `Partito da ${titolo(f.stazione)} alle ${fmtOra(f.partenzaReale)}`
    : eff
      ? prog && prog !== eff
        ? `A ${titolo(f.stazione)} · programmato ${prog}, ora ${eff} · può ancora cambiare`
        : `A ${titolo(f.stazione)} · partenza ${fmtOra(f.partenza_teorica)} · può ancora cambiare`
      : `A ${titolo(f.stazione)} · binario non ancora assegnato`;
}

function renderFermate() {
  const prossima = indiceProssima();
  const discesa = $("discesa").value;
  const lista = $("fermate");
  lista.classList.toggle("entra", fermateDaAnimare);
  lista.innerHTML = treno.fermate
    .map((f, i) => {
      const reale = f.arrivoReale || f.partenzaReale;
      const teorica = f.arrivo_teorico || f.partenza_teorica;
      const prevista = f.effettiva && f.effettiva !== teorica ? f.effettiva : null;
      const orari = reale
        ? `<span class="reale">${fmtOra(reale)}</span>`
        : prevista
          ? `<span class="prog">${fmtOra(teorica)}</span><span class="reale">${fmtOra(prevista)}</span>`
          : fmtOra(teorica);
      const bin = f.binarioEffettivoPartenzaDescrizione || f.binarioEffettivoArrivoDescrizione;
      const classi = [
        fermataPassata(f) ? "passata" : "",
        i === prossima && !treno.arrivato ? "prossima" : "",
        f.stazione === discesa ? "discesa" : "",
      ].join(" ");
      return `<li class="${classi}" style="--i:${Math.min(i, 14)}"><span>${titolo(f.stazione)}${bin ? ` · bin. ${bin}` : ""}</span><span class="orari">${orari}</span></li>`;
    })
    .join("");
  fermateDaAnimare = false;
  const totale = treno.fermate.length - 1;
  const fatte = Math.min(prossima, totale);
  $("progress").style.width = totale ? `${(fatte / totale) * 100}%` : "0%";
}

function renderViaggio() {
  const discesa = $("discesa").value;
  const idxD = treno.fermate.findIndex((f) => f.stazione === discesa);
  const prossima = indiceProssima();
  const mancanti = idxD - prossima; // 0 = la prossima è la discesa
  const el = $("mancanti");
  if (treno.arrivato) el.textContent = "Sei arrivato.";
  else if (mancanti < 0) el.textContent = `La fermata di ${titolo(discesa)} è già passata.`;
  else if (mancanti === 0) el.textContent = `Prossima fermata: ${titolo(discesa)}. Preparati a scendere!`;
  else
    el.textContent = `${mancanti + 1} fermate a ${titolo(discesa)} · prossima: ${titolo(treno.fermate[prossima].stazione)}`;

  if (mancantiPrecedente && el.textContent !== mancantiPrecedente) anima(el, "pop");
  mancantiPrecedente = el.textContent;
  if (!viaggio) return;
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

// Eventi
$("form-treno").addEventListener("submit", (e) => {
  e.preventDefault();
  cercaTreno($("numero").value);
});
$("salita").addEventListener("change", () => { binarioPrecedente = null; $("avviso-binario").hidden = true; render(); });
$("discesa").addEventListener("change", () => { avvisoDueFatto = false; overlayFatto = false; render(); });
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
    try { wakeLock = await navigator.wakeLock?.request("screen"); } catch {}
    toast("Modalità viaggio attiva: ti avviso prima della tua fermata. Tieni l'app aperta.");
    renderViaggio();
  } else {
    try { await wakeLock?.release(); } catch {}
    wakeLock = null;
  }
});
$("overlay-ok").addEventListener("click", () => ($("overlay-scendi").hidden = true));

// Tabellone partenze
let stazioniCache = [];
$("stazione").addEventListener("input", async (e) => {
  const nome = e.target.value.trim();
  if (nome.length < 3) return;
  try {
    const { stazioni } = await api({ action: "stazione", nome });
    stazioniCache = stazioni;
    $("stazioni-list").innerHTML = stazioni
      .map((s) => `<option value="${titolo(s.nome)}">`)
      .join("");
  } catch {}
});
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
    const { partenze } = await api({ action: "partenze", codice: st.codice });
    const box = $("partenze");
    if (!partenze.length) {
      box.innerHTML = "<p class='muted'>Nessuna partenza nelle prossime ore.</p>";
      return;
    }
    box.innerHTML = "";
    partenze.slice(0, 20).forEach((p, i) => {
      const b = document.createElement("button");
      b.className = "partenza";
      b.style.setProperty("--i", Math.min(i, 14));
      const rit = p.ritardo > 0 ? ` · +${p.ritardo} min` : "";
      const bin = p.binarioEffettivoPartenzaDescrizione || p.binarioProgrammatoPartenzaDescrizione || "–";
      b.innerHTML = `<span><strong>${p.compOrarioPartenza || ""}</strong> ${(p.compNumeroTreno || "").trim()} → ${titolo(p.destinazione)}${rit}</span><span class="bin">${bin}</span>`;
      b.onclick = () => {
        cercaTreno(String(p.numeroTreno));
        window.scrollTo({ top: 0, behavior: "smooth" });
      };
      box.append(b);
    });
  } catch (err) {
    errore(err.message);
  } finally {
    setLoading(btnTabellone, false);
  }
});

renderAbituali();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
