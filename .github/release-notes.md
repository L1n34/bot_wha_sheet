Scarica qui sotto, sotto **Assets**, il file per il tuo computer.

| Sistema | File |
|---|---|
| Windows 64 bit | `WhatsApp-Bot.exe` |
| Mac con chip Apple (M1, M2, M3, M4) | `WhatsApp-Bot-mac-arm64.zip` |
| Mac con processore Intel | `WhatsApp-Bot-mac-x64.zip` |

### Novita' di questa versione

Una sola lista, una riga per voce, invece del solo link al foglio Google:

- **Numero** (con prefisso: `+39 ...` oppure `0039 ...`) → invio diretto, come prima
- **Link di un gruppo** (`https://chat.whatsapp.com/...`) → apre la chat del gruppo e invia li'
- **Link di un Google Sheet** → il bot apre quel foglio e si ferma: seleziona le celle con i numeri
  da inviare, premi «Continua» e l'invio riprende con la colorazione di sempre

Le righe si possono mischiare liberamente nella stessa lista, nell'ordine che preferisci.

Per le righe lette da un foglio, il bot riconosce anche chi e' gia' un contatto salvato su
WhatsApp: colora la cella di **giallo ocra** invece che verde, e manda prima a chi ha gia' un
nome salvato. Il bottone «Controlla risposte» segnala i contatti gia' salvati allo stesso modo,
senza inviare nulla.

### Cosa c'e'

- Invio a numeri, gruppi e fogli Google nella stessa lista
- Colorazione verde (o giallo ocra per i contatti gia' salvati) della cella a invio riuscito, per le righe lette da un foglio
- Contatti gia' salvati mandati per primi
- Slider del ritmo: da 5 a 180 secondi di pausa media tra una voce e l'altra
- Tempo stimato e ora di fine prevista
- Da 1 a 9 messaggi alternati a rotazione
- Pausa, Stop e ripartenza senza chiudere il programma
- Avviso automatico quando esce una versione nuova

### Note

Il numero deve avere il prefisso internazionale, `+39 ...` oppure `0039 ...`. Senza prefisso
viene segnalato come errore e non inviato.

Su Windows, alla schermata "Windows ha protetto il PC": Ulteriori informazioni, poi Esegui comunque.

Su Mac, dopo aver spostato l'app in Applicazioni, al primo avvio il sistema la blocca: apri
Impostazioni di Sistema, Privacy e sicurezza, scorri in fondo e premi "Apri comunque".

Istruzioni complete: [ISTRUZIONI.md](../../blob/main/ISTRUZIONI.md)
