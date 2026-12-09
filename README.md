# Il mio treno

App web indipendente per seguire il proprio treno in tempo reale: binario in
cifre grandi, ritardo, fermate, avviso se il binario cambia e avviso quando
sta per arrivare la fermata in cui scendere. Dati ufficiali
[Viaggiatreno](http://www.viaggiatreno.it) (Trenitalia/RFI), gli stessi dei
tabelloni in stazione.

Nata come Space personale in Muse, questa è la versione sito: codice su
GitHub, hosting su Vercel, installabile sulla schermata home del telefono
come una vera app (PWA).

## Come funziona

- **Sito statico** (`index.html`, `style.css`, `app.js`): HTML/CSS/JS vanilla,
  nessun build step.
- **Proxy serverless** (`api/treno.js`): funzione Vercel che chiama
  Viaggiatreno dal server, così il browser non viene bloccato dal CORS.
  Valida gli input, tiene una cache di 20 secondi e restituisce JSON pulito.
- **PWA** (`manifest.json`, `sw.js`, `icons/`): installabile sulla home; il
  service worker mette in cache solo la shell dell'app, mai i dati dei treni.

### Funzioni

- Ricerca per numero treno, con binario di partenza in grande per la stazione
  di salita scelta e avviso (con vibrazione) se il binario cambia.
- Ritardo, fermate con orari programmati e reali/previsti, barra di
  progressione del percorso, aggiornamento automatico ogni 30 secondi.
- Treni abituali salvati nel browser (`localStorage`); preimpostati
  3665 Spresiano → Venezia Mestre e 3506 Venezia Mestre → Padova.
- Modalità viaggio: scegli la stazione di discesa e l'app ti avvisa due
  fermate prima e con un avviso a tutto schermo (con vibrazione) quando la
  prossima fermata è la tua. Tiene lo schermo acceso (Wake Lock, se
  supportato). Gli avvisi funzionano con l'app aperta: non sono notifiche
  push a telefono bloccato.
- Tabellone partenze per stazione, con ricerca stazione e tocco su un treno
  per aprirlo.

## Endpoint Viaggiatreno usati

Base: `http://www.viaggiatreno.it/infomobilita/resteasy/viaggiatreno/`
(verificati il 9 dicembre 2026 con treni reali)

| Endpoint | Uso |
| --- | --- |
| `cercaNumeroTrenoTrenoAutocomplete/{numero}` | Trova la corsa del giorno per numero treno |
| `andamentoTreno/{codOrigine}/{numero}/{timestamp}` | Fermate, binari, ritardi, rilevamenti |
| `autocompletaStazione/{nome}` | Ricerca stazione per nome |
| `partenze/{codStazione}/{data}` | Tabellone partenze |

Note tecniche:

- Viaggiatreno risponde su **http** con uno User-Agent da browser; senza UA
  (o su https da alcuni indirizzi IP) il CDN Akamai può rispondere
  "Access Denied". Il proxy imposta sempre l'UA.
- Se in futuro le funzioni Vercel venissero bloccate da Akamai, l'app mostra
  un errore chiaro e riprova ogni 30 secondi; in quel caso andrebbe valutato
  un proxy alternativo.
- I dati distinguono orari programmati, previsti ed effettivi: l'interfaccia
  li mostra in modo esplicito e avvisa che il binario può cambiare fino alla
  partenza.

## Sviluppo locale

```sh
node dev-server.mjs        # http://localhost:5173
```

Il dev server serve i file statici ed emula la funzione `/api/treno`
importando lo stesso handler usato da Vercel.

## Pubblicare su Vercel

1. Crea un repository GitHub con questi file e collegalo a Vercel
   (Import Project), oppure dalla cartella: `npx vercel`.
2. Nessuna configurazione richiesta: framework "Other", nessun build
   command, output = radice del progetto. La cartella `api/` viene rilevata
   automaticamente come funzioni serverless.
3. Ogni push su GitHub aggiorna il sito da solo.

## Limiti noti

- Avvisi solo con app aperta (niente notifiche push).
- I treni abituali sono salvati nel singolo browser/dispositivo.
- La ricerca trova la corsa del giorno corrente per quel numero treno.
