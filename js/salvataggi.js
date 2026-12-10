// Salvataggi sul dispositivo (localStorage): treni abituali e stazione
// abituale del tabellone. Restano nel browser, mai inviati a server.

// Nessun treno abituale preimpostato: un nuovo utente parte vuoto e salva
// i suoi. Migrazione una tantum per chi usava già il sito quando c'erano
// i default: se esistono altri salvataggi (stazione abituale) ma non la
// chiave "abituali", i vecchi default vengono salvati e mantenuti.
const ABITUALI_VECCHI_DEFAULT = [
  { numero: "3665", salita: "SPRESIANO", discesa: "VENEZIA MESTRE" },
  { numero: "3506", salita: "VENEZIA MESTRE", discesa: "PADOVA" },
];

export function abituali() {
  try {
    const raw = localStorage.getItem("abituali");
    if (raw !== null) {
      const v = JSON.parse(raw);
      if (Array.isArray(v)) return v;
    } else if (localStorage.getItem("stazioneAbituale")) {
      salvaAbituali(ABITUALI_VECCHI_DEFAULT);
      return ABITUALI_VECCHI_DEFAULT;
    }
  } catch {}
  return [];
}
export function salvaAbituali(v) {
  localStorage.setItem("abituali", JSON.stringify(v));
}

// Stazione abituale del tabellone: una sola, nessuna preimpostata.
export function stazioneAbituale() {
  try {
    const v = JSON.parse(localStorage.getItem("stazioneAbituale"));
    if (v && v.codice && v.nome) return v;
  } catch {}
  return null;
}
export function salvaStazioneAbituale(st) {
  localStorage.setItem("stazioneAbituale", JSON.stringify(st));
}
export function rimuoviStazioneAbituale() {
  localStorage.removeItem("stazioneAbituale");
}
