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
