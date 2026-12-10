// Test della logica pura (js/logica.js) con una risposta Viaggiatreno
// reale salvata come fixture. Lancio: npm test (node --test, zero dipendenze).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  fermataPartita, fermataSoppressa, statoBinario, indiceProssima,
  distanzaMetri, dataViaggiatreno,
} from "../js/logica.js";

const treno = JSON.parse(
  readFileSync(new URL("./fixtures/andamento-3665.json", import.meta.url), "utf8")
);
// Fermate fixture: CONEGLIANO, SPRESIANO, TREVISO CENTRALE, PREGANZIOL,
// MOGLIANO VENETO, VENEZIA MESTRE GAZZERA, VENEZIA MESTRE, VENEZIA S.LUCIA
const con = (modifiche, meta = {}) => {
  const fermate = treno.fermate.map((f, i) => ({ ...f, ...(modifiche[i] || {}) }));
  return indiceProssima(fermate, { ...treno, ...meta });
};
const T = 1796920000000;

test("treno non partito: prossima è l'origine", () => {
  assert.equal(con({}), 0);
});

test("arrivato in stazione ma non partito: la fermata non è passata", () => {
  // Bug "Partito da Venezia Mestre alle –" col treno ancora al binario.
  const mestre = treno.fermate[6];
  assert.equal(fermataPartita({ ...mestre, arrivoReale: T }), false);
  assert.equal(fermataPartita({ ...mestre, arrivoReale: T, partenzaReale: T + 60000 }), true);
  // Capolinea: basta l'arrivo.
  assert.equal(fermataPartita({ arrivoReale: T }, { ultima: true }), true);
  // Indice: in stazione a Mestre (6), prossima resta Mestre -> avviso discesa.
  assert.equal(
    con({ 0: { partenzaReale: T }, 6: { arrivoReale: T } }, { nonPartito: false }),
    6
  );
});

test("rilevamenti mancanti: non si blocca alla prima fermata senza orario", () => {
  // Rilevati solo origine e Treviso; Spresiano senza orari reali.
  // La prossima deve essere Preganziol (3), non Spresiano (1).
  assert.equal(
    con({ 0: { partenzaReale: T }, 2: { arrivoReale: T, partenzaReale: T } }),
    3
  );
});

test("ultimo rilevamento dichiarato senza orari sulle fermate", () => {
  assert.equal(
    con({}, { stazioneUltimoRilevamento: "TREVISO CENTRALE", inStazione: false }),
    3
  );
  assert.equal(
    con({}, { stazioneUltimoRilevamento: "TREVISO CENTRALE", inStazione: true }),
    2
  );
});

test("fermate soppresse vengono saltate", () => {
  const soppresse = [{ id: treno.fermate[3].id, stazione: "PREGANZIOL" }];
  assert.equal(fermataSoppressa(treno.fermate[3], soppresse), true);
  assert.equal(
    con(
      { 0: { partenzaReale: T }, 2: { partenzaReale: T } },
      { fermateSoppresse: soppresse }
    ),
    4 // salta Preganziol soppressa, prossima Mogliano
  );
});

test("treno arrivato: prossima è il capolinea", () => {
  assert.equal(con({}, { arrivato: true }), treno.fermate.length - 1);
});

test("distanza Spresiano-Venezia Mestre circa 33 km", () => {
  const spresiano = { lat: 45.772, lon: 12.26 };
  const mestre = { lat: 45.482, lon: 12.232 };
  const d = distanzaMetri(spresiano, mestre);
  assert.ok(d > 30000 && d < 36000, `distanza ${d}`);
  assert.equal(distanzaMetri(spresiano, spresiano), 0);
});

test("data Viaggiatreno: ora solare e ora legale Europe/Rome", () => {
  // 10 dicembre 2026, 12:45 a Roma = 11:45 UTC, GMT+0100, giovedì.
  assert.equal(
    dataViaggiatreno(new Date("2026-12-10T11:45:00Z")),
    "Thu Dec 10 2026 12:45:00 GMT+0100"
  );
  // 15 luglio 2026, 12:45 a Roma = 10:45 UTC, GMT+0200, mercoledì.
  assert.equal(
    dataViaggiatreno(new Date("2026-07-15T10:45:00Z")),
    "Wed Jul 15 2026 12:45:00 GMT+0200"
  );
});

test("binario programmato distinto da effettivo", () => {
  // Fixture reale: Conegliano ha solo il programmato "3".
  assert.deepEqual(statoBinario(treno.fermate[0]), { numero: "3", tipo: "programmato", programmato: "3" });
  assert.deepEqual(
    statoBinario({ binarioProgrammatoPartenzaDescrizione: "3", binarioEffettivoPartenzaDescrizione: "5" }),
    { numero: "5", tipo: "effettivo", programmato: "3" }
  );
  assert.deepEqual(statoBinario(treno.fermate.at(-1)), { numero: "–", tipo: "assente", programmato: null });
  assert.equal(statoBinario(null).tipo, "assente");
});

import { avanzamentoContinuo, frazioneGpsSulTratto } from "../js/logica.js";

// Orari fixture: Conegliano part. 17:29, Spresiano arr. 17:38,
// Treviso arr. 17:49, Preganziol 17:57, Mogliano 18:02, Gazzera 18:08,
// Mestre 18:16, S.Lucia 18:23 (epoch ms nella fixture).
const T0 = treno.fermate[0].partenza_teorica;
const conFermate = (modifiche) =>
  treno.fermate.map((f, i) => ({ ...f, ...(modifiche[i] || {}) }));

test("avanzamento: non partito resta all'origine anche dopo l'orario", () => {
  const a = avanzamentoContinuo(treno.fermate, treno, T0 + 10 * 60_000);
  assert.equal(a.posizione, 0);
  assert.equal(a.stato, "non-partito");
});

test("avanzamento: metà tratta interpolata nel tempo", () => {
  // Partito da Conegliano all'orario, arrivo Spresiano previsto effettiva.
  const fermate = conFermate({
    0: { partenzaReale: T0 },
    1: { effettiva: T0 + 9 * 60_000 },
  });
  const meta = { ...treno, nonPartito: false };
  const inizio = avanzamentoContinuo(fermate, meta, T0);
  assert.equal(inizio.posizione, 0);
  const metaTratta = avanzamentoContinuo(fermate, meta, T0 + 4.5 * 60_000);
  assert.ok(Math.abs(metaTratta.posizione - 0.5) < 0.01, `${metaTratta.posizione}`);
  assert.equal(metaTratta.prossima, 1);
  assert.equal(metaTratta.stato, "in-viaggio");
});

test("avanzamento: non supera la prossima prima dell'arrivo rilevato", () => {
  const fermate = conFermate({
    0: { partenzaReale: T0 },
    1: { effettiva: T0 + 9 * 60_000 },
  });
  const meta = { ...treno, nonPartito: false };
  // 5 minuti dopo l'arrivo previsto, nessun rilevamento: appena prima.
  const a = avanzamentoContinuo(fermate, meta, T0 + 14 * 60_000);
  assert.ok(a.posizione < 1 && a.posizione > 0.9, `${a.posizione}`);
});

test("avanzamento: fermo in stazione sul pallino", () => {
  const fermate = conFermate({
    0: { partenzaReale: T0 },
    6: { arrivoReale: T0 + 47 * 60_000 },
  });
  const a = avanzamentoContinuo(fermate, { ...treno, nonPartito: false }, T0 + 48 * 60_000);
  assert.equal(a.posizione, 6);
  assert.equal(a.stato, "in-stazione");
});

test("avanzamento: attraversa le fermate soppresse senza saltare", () => {
  // Partito da Treviso (2), Preganziol (3) soppressa, prossima Mogliano (4).
  const tTreviso = treno.fermate[2].partenza_teorica;
  const fermate = conFermate({
    0: { partenzaReale: T0 },
    2: { arrivoReale: tTreviso - 2 * 60_000, partenzaReale: tTreviso },
  });
  const meta = {
    ...treno, nonPartito: false,
    fermateSoppresse: [{ id: treno.fermate[3].id, stazione: "PREGANZIOL" }],
  };
  // All'orario di passaggio a Preganziol l'indicatore è circa sul suo pallino.
  const a = avanzamentoContinuo(fermate, meta, treno.fermate[3].arrivo_teorico);
  assert.equal(a.prossima, 4);
  assert.ok(Math.abs(a.posizione - 3) < 0.15, `${a.posizione}`);
  // E si muove con continuità: un minuto dopo è più avanti, senza salti.
  const b = avanzamentoContinuo(fermate, meta, treno.fermate[3].arrivo_teorico + 60_000);
  assert.ok(b.posizione > a.posizione && b.posizione - a.posizione < 0.5);
});

test("avanzamento: senza effettiva usa programmato più ritardo", () => {
  const fermate = conFermate({ 0: { partenzaReale: T0 } });
  const meta = { ...treno, nonPartito: false, ritardo: 10 };
  // Arrivo Spresiano programmato +9 min, col ritardo diventa +19:
  // a +9 minuti siamo circa a metà, non già arrivati.
  const a = avanzamentoContinuo(fermate, meta, T0 + 9 * 60_000);
  assert.ok(a.posizione > 0.3 && a.posizione < 0.7, `${a.posizione}`);
});

test("avanzamento: arrivato a destinazione", () => {
  const a = avanzamentoContinuo(treno.fermate, { ...treno, arrivato: true }, T0 + 3600_000);
  assert.equal(a.posizione, treno.fermate.length - 1);
  assert.equal(a.stato, "arrivato");
});

test("GPS: proiezione sul tratto e punti fuori linea", () => {
  const a = { lat: 45.772, lon: 12.26 }; // Spresiano circa
  const b = { lat: 45.482, lon: 12.232 }; // Mestre circa
  const mezzo = { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 };
  assert.ok(Math.abs(frazioneGpsSulTratto(mezzo, a, b) - 0.5) < 0.02);
  assert.equal(frazioneGpsSulTratto({ lat: 45.0, lon: 13.5 }, a, b), null);
  assert.equal(frazioneGpsSulTratto(null, a, b), null);
});

test("avanzamento: GPS fresco e coerente raffina la stima", () => {
  const fermate = conFermate({
    0: { partenzaReale: T0 },
    1: { effettiva: T0 + 9 * 60_000 },
  });
  const meta = { ...treno, nonPartito: false };
  const now = T0 + 4.5 * 60_000; // tempo: metà tratta
  const coordinate = {
    [fermate[0].id]: { lat: 45.886, lon: 12.297 }, // Conegliano circa
    [fermate[1].id]: { lat: 45.772, lon: 12.26 }, // Spresiano circa
  };
  // GPS al 75% del tratto: la posizione si sposta verso il GPS.
  const posizione = {
    lat: 45.886 + (45.772 - 45.886) * 0.75,
    lon: 12.297 + (12.26 - 12.297) * 0.75,
    precisione: 20, at: now,
  };
  const a = avanzamentoContinuo(fermate, meta, now, { posizione, coordinate });
  assert.equal(a.fonte, "gps+tempo");
  assert.ok(a.posizione > 0.55 && a.posizione < 0.75, `${a.posizione}`);
  // GPS vecchio o impreciso: ignorato, resta la stima temporale.
  const vecchio = avanzamentoContinuo(fermate, meta, now, {
    posizione: { ...posizione, at: now - 120_000 }, coordinate,
  });
  assert.equal(vecchio.fonte, "tempo");
  assert.ok(Math.abs(vecchio.posizione - 0.5) < 0.01);
});
