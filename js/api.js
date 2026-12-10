// Chiamate al proxy /api/treno (che a sua volta parla con Viaggiatreno).
// Timeout lato client e niente cache HTTP: una richiesta appesa sulla rete
// mobile non deve bloccare l'aggiornamento automatico della corsa, e i dati
// live non devono arrivare da una copia vecchia del browser.
export async function api(params, timeoutMs = 15_000) {
  const controller = new AbortController();
  const scadenza = setTimeout(() => controller.abort(), timeoutMs);
  let r;
  try {
    r = await fetch(`api/treno?${new URLSearchParams(params)}`, {
      cache: "no-store",
      signal: controller.signal,
    });
  } catch (e) {
    if (e?.name === "AbortError")
      throw new Error("Il servizio orari ci sta mettendo troppo a rispondere.");
    throw e;
  } finally {
    clearTimeout(scadenza);
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || "Servizio orari non disponibile.");
  return data;
}
