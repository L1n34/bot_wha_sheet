# WhatsApp Bot — versione con Google Sheet

Bot per Windows che legge i numeri selezionati in un Google Sheet, scrive a ciascuno su
WhatsApp Web e colora di verde la cella quando il messaggio è partito.

## Scarica

Il programma si scarica dalla sezione **[Releases](../../releases)**: apri la release più
recente e, sotto **Assets**, scegli il file per il tuo computer.

| Sistema | File |
|---|---|
| Windows 64 bit | `WhatsApp-Bot.exe` |
| Mac con chip Apple (M1, M2, M3, M4) | `WhatsApp-Bot-mac-arm64.zip` |
| Mac con processore Intel | `WhatsApp-Bot-mac-x64.zip` |

Su Windows non serve installare nulla: è un unico file, doppio clic e parte.

Su Mac il programma non è firmato con un account sviluppatore Apple, quindi dopo averlo
spostato in Applicazioni vanno dati due comandi nel Terminale, una volta sola:

```bash
codesign --force --deep --sign - "/Applications/WhatsApp Bot.app"
xattr -dr com.apple.quarantine "/Applications/WhatsApp Bot.app"
```

Il procedimento completo è in [ISTRUZIONI.md](ISTRUZIONI.md).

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
npx electron-builder --win portable --x64        # Windows
npx electron-builder --mac zip --arm64 --x64    # Mac
```

L'eseguibile finisce in `dist/`.

## Contatti

Per problemi o segnalazioni: [Telegram](https://t.me/L1n34)
