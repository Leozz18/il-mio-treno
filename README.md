# Il mio treno

👉 **Provalo qui: https://il-mio-treno.vercel.app**

Un sito semplice per seguire il proprio treno in tempo reale: binario in
cifre grandi, ritardo, fermate, avviso se il binario cambia e avviso quando
sta per arrivare la fermata in cui devi scendere. Gratis, senza pubblicità
e senza registrazione. Puoi aggiungerlo alla schermata home del telefono e
usarlo come una vera app.

## Perché l'ho fatto

Faccio spesso la tratta Spresiano–Padova cambiando a Venezia Mestre per
l'università, e ogni volta è la stessa storia: controllo il binario dieci
volte perché ho sempre paura che cambi all'ultimo, e una volta sul treno
sto col telefono in mano a controllare le fermate perché ho il terrore di
distrarmi e saltare la mia.

A un certo punto mi sono rotto e mi sono fatto questo sito. Magari serve
anche a qualcun altro che fa il pendolare.

## Come si usa

1. Inserisci il **numero del treno** (quello scritto sul tabellone o sul
   biglietto) e cerca.
2. Vedi subito **binario**, **ritardo** e tutte le **fermate**, aggiornati
   automaticamente ogni 30 secondi. Se il binario cambia, il sito te lo
   segnala e vibra.
3. In **modalità viaggio** scegli la stazione in cui devi scendere: ti
   avvisa quando mancano due fermate e, con un avviso a tutto schermo e
   vibrazione, quando la prossima fermata è la tua.
4. Puoi salvarti i **treni che prendi sempre** per aprirli con un tocco, e
   c'è anche il **tabellone partenze** per stazione.

I dati sono quelli ufficiali di [Viaggiatreno](http://www.viaggiatreno.it)
(Trenitalia/RFI), gli stessi dei tabelloni in stazione. Orari programmati,
previsti ed effettivi sono mostrati in modo distinto, e il binario può
sempre cambiare fino alla partenza: il sito te lo ricorda.

## Limiti noti (onesti)

- Gli avvisi funzionano **con il sito/app aperto**: non sono notifiche push
  a telefono bloccato.
- I treni abituali sono salvati nel singolo browser/dispositivo.
- La ricerca trova la corsa del giorno corrente per quel numero treno.

## Per i curiosi

HTML/CSS/JS vanilla a moduli, nessun build step, una piccola funzione
serverless che fa da proxy a Viaggiatreno e PWA installabile sulla home.
La logica (fermate, distanze, date) sta in `js/logica.js` con test in
`tests/`: si lanciano con `npm test`, senza installare niente.

Feedback, bug e idee sono benvenuti: apri una issue qui su GitHub.
