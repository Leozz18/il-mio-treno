// Chiamate al proxy /api/treno (che a sua volta parla con Viaggiatreno).
export async function api(params) {
  const r = await fetch(`api/treno?${new URLSearchParams(params)}`);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || "Servizio orari non disponibile.");
  return data;
}
