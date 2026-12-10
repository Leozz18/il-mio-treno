// Posizione GPS del telefono.
// La posizione non lascia mai il dispositivo: le coordinate delle stazioni
// arrivano dal proxy e i calcoli di distanza avvengono nel browser.
import { distanzaMetri, fmtDistanza } from "./logica.js";

export { distanzaMetri, fmtDistanza };

const daPosizione = (p) => ({
  lat: p.coords.latitude,
  lon: p.coords.longitude,
  precisione: p.coords.accuracy || null,
  at: Date.now(),
});

export function chiediPosizione() {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator))
      return reject(new Error("Questo dispositivo non supporta la posizione GPS."));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve(daPosizione(p)),
      (e) =>
        reject(
          new Error(
            e.code === 1
              ? "Permesso posizione negato. Puoi scegliere la stazione a mano, oppure dare il permesso nelle impostazioni del browser."
              : e.code === 3
                ? "La posizione ci mette troppo ad arrivare. Riprova tra poco, magari all'aperto."
                : "Posizione non disponibile ora. Puoi scegliere la stazione a mano."
          )
        ),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 }
    );
  });
}

let watchId = null;
export function avviaWatchPosizione(onPosizione) {
  if (watchId !== null || !("geolocation" in navigator)) return;
  watchId = navigator.geolocation.watchPosition(
    (p) => onPosizione(daPosizione(p)),
    () => {}, // GPS assente/impreciso: restano gli avvisi dai dati Viaggiatreno
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 }
  );
}
export function fermaWatchPosizione() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
}
