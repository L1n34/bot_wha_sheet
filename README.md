# WhatsApp Bot — versione con Google Sheet

Bot per Windows che legge i numeri selezionati in un Google Sheet, scrive a ciascuno su
WhatsApp Web e colora di verde la cella quando il messaggio è partito.

## Scarica

Il programma si scarica dalla sezione **[Releases](../../releases)**: apri la release più
recente e, sotto **Assets**, clicca `WhatsApp-Bot.exe`.

Non serve installare nulla: è un unico file, doppio clic e parte.

## Istruzioni

Tutto il funzionamento è spiegato in **[ISTRUZIONI.md](ISTRUZIONI.md)**: primo avvio, formato
dei numeri, ritmo di invio, messaggi a rotazione, dove stanno i dati e cosa fare quando
qualcosa non va.

## Versione con lista di numeri

Se preferisci incollare i numeri a mano invece di usare un foglio, c'è un programma separato:
[bot_wha_list](https://github.com/L1n34/bot_wha_list).

## Compilare da sorgente

Serve [Node.js](https://nodejs.org/).

```bash
npm install
npx electron-builder --win portable --x64
```

L'eseguibile finisce in `dist/`.

## Contatti

Per problemi o segnalazioni: [Telegram](https://t.me/L1n34)
