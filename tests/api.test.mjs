// Test del client API (js/api.js): i dati live non devono arrivare dalla
// cache HTTP e una richiesta appesa deve scadere, non bloccare il refresh
// automatico della corsa. Lancio: npm test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { api } from "../js/api.js";

test("api chiede dati freschi, senza cache HTTP", async () => {
  const fetchOriginale = globalThis.fetch;
  let opzioni;
  globalThis.fetch = async (url, opts) => {
    opzioni = opts;
    assert.match(url, /^api\/treno\?action=andamento/);
    return { ok: true, json: async () => ({ treno: { numeroTreno: 3665 } }) };
  };
  try {
    const dati = await api({ action: "andamento", numero: 3665 });
    assert.equal(dati.treno.numeroTreno, 3665);
    assert.equal(opzioni.cache, "no-store");
    assert.ok(opzioni.signal instanceof AbortSignal);
  } finally {
    globalThis.fetch = fetchOriginale;
  }
});

test("api scade invece di restare appesa", async () => {
  const fetchOriginale = globalThis.fetch;
  globalThis.fetch = (url, opts) =>
    new Promise((_, reject) => {
      opts.signal.addEventListener("abort", () => {
        const e = new Error("aborted");
        e.name = "AbortError";
        reject(e);
      });
    });
  try {
    await assert.rejects(
      api({ action: "andamento", numero: 3665 }, 20),
      /ci sta mettendo troppo/
    );
  } finally {
    globalThis.fetch = fetchOriginale;
  }
});
