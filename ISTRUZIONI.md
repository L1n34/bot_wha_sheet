# WhatsApp Bot — numeri, gruppi e fogli Google

File: **`WhatsApp-Bot.exe`**

## Cosa fa

Scrivi una lista, una riga per ciascun destinatario: un numero di telefono, il link di un
gruppo WhatsApp, oppure il link di un Google Sheet. Il bot riconosce da solo il tipo di ogni
riga:

- **Numero** (con prefisso internazionale) → apre la chat e scrive su WhatsApp Web, come prima.
- **Link di un gruppo** (`https://chat.whatsapp.com/...`) → a seconda di cosa scegli nell'interruttore
  "Per i gruppi" (vedi sotto), apre quella chat e scrive lì, oppure ne legge i partecipanti e li
  scrive su un Google Sheet.
- **Link di un Google Sheet** → il bot apre quel foglio e si **ferma**: seleziona con il mouse
  le celle con i numeri da contattare, poi premi **«Continua»** nella finestra del bot. Quando il
  messaggio parte, la cella si colora di verde o di giallo ocra (vedi più sotto), così puoi
  rilanciare il bot senza doppioni.

Le tre cose si possono mischiare liberamente nella stessa lista, nell'ordine che preferisci.

### Per i gruppi: scrivere o estrarre i numeri

Sopra la lista c'è un interruttore con due scelte, valido per **tutti** i gruppi della lista:

- **Scrivi al gruppo** (il comportamento di sempre): apre il gruppo e scrive il messaggio.
- **Estrai numeri su foglio Google**: per ogni gruppo il bot apre la scheda "Info gruppo", legge
  l'elenco dei partecipanti e scrive, uno per riga, il numero (e il nome, se è un contatto già
  salvato) su un Google Sheet a tua scelta. **Non manda nessun messaggio.** Per ogni gruppo il bot
  si ferma e aspetta che tu indichi, con il mouse, la cella di partenza nel foglio dove scrivere;
  premi **«Continua»** per farlo proseguire.

Se un partecipante è già un contatto salvato in rubrica, WhatsApp mostra solo il suo nome e non il
numero: il bot apre allora la scheda di quel contatto per leggere il numero vero, e lo scrive
comunque, con il nome salvato nella colonna accanto. Per questo l'estrazione richiede qualche
secondo in più per ogni contatto già salvato: è il tempo necessario per essere sicuri di avere
sempre il numero, anche per chi è già in rubrica.

Questa funzione è disponibile solo in questa versione (con i Google Sheet): le altre due versioni
del bot (solo lista, e quella per Android) permettono comunque di scrivere ai gruppi, ma non di
estrarne i partecipanti.

## Cosa serve

- Windows 10 o 11 a 64 bit, oppure un Mac con chip Apple o Intel, con connessione internet
- Un account Google con accesso al foglio, solo se usi righe con un link a un Google Sheet, oppure se scegli di estrarre i numeri dei gruppi su un foglio
- Il telefono con WhatsApp, serve solo per il QR la prima volta
- Un browser tra Chrome, Edge, Opera, Vivaldi o Brave. Edge è già in Windows. **Firefox non è supportato.**

Il foglio può essere un foglio Google normale oppure un file `.xlsx` aperto dentro Google Sheets: funzionano entrambi.

## Scaricare il programma

Il programma si scarica dalla pagina GitHub del progetto:

**https://github.com/L1n34/bot_wha_sheet/releases**

1. Apri il link qui sopra.
2. Apri la release più recente, quella in cima con l'etichetta **Latest**.
3. In fondo, sotto **Assets**, clicca il file per la tua versione del sistema operativo.
4. Il browser potrebbe avvisare che il file può essere pericoloso: scegli **Mantieni** o **Conserva comunque**. Succede perché il file non è firmato, non perché ci sia qualcosa che non va.

Non serve scaricare il codice (`Source code.zip`): basta il file `.exe`.

## Installazione

Nessuna. È un unico file: doppio clic su `WhatsApp-Bot.exe` e parte.

Se compare «Windows ha protetto il PC», clicca **Ulteriori informazioni** e poi **Esegui comunque**. Succede perché il file non è firmato.

## Su Mac

Il programma c'è anche per Mac, in due versioni: scegli quella giusta per il tuo computer.

Per sapere quale ti serve: menu Apple in alto a sinistra → **Informazioni su questo Mac**.

| Cosa leggi | File da scaricare |
|---|---|
| Chip Apple M1, M2, M3, M4 | `WhatsApp-Bot-mac-arm64.zip` |
| Processore Intel | `WhatsApp-Bot-mac-x64.zip` |

### Installazione

1. Scarica lo zip dalla pagina Releases e aprilo con un doppio clic: compare **WhatsApp Bot.app**.
2. Trascinalo nella cartella **Applicazioni**.
3. Apri **Terminale** (Launchpad → Altro → Terminale) e incolla questi due comandi, uno alla volta, premendo Invio dopo ciascuno:

```bash
codesign --force --deep --sign - "/Applications/WhatsApp Bot.app"
xattr -dr com.apple.quarantine "/Applications/WhatsApp Bot.app"
```

4. Ora apri il programma normalmente dalla cartella Applicazioni.

### Perché servono quei comandi

Il programma non è firmato con un account sviluppatore Apple, che è a pagamento. Sui Mac con chip Apple un'app non firmata non parte affatto, e su tutti i Mac il sistema blocca comunque i programmi scaricati da internet.

Il primo comando applica una firma locale al programma, fatta sul tuo Mac con lo strumento di Apple. Il secondo toglie l'etichetta "scaricato da internet". Vanno dati una volta sola: dopo, il programma si apre come qualsiasi altro.

Se il Terminale risponde che manca `codesign`, accetta la proposta di installare gli strumenti da riga di comando e poi ridai il comando.

### Differenze rispetto a Windows

- Il browser deve stare nella cartella **Applicazioni**: il programma cerca lì Chrome, Edge, Brave, Vivaldi, Opera e Chromium.
- Le scorciatoie usate nel foglio sono quelle del Mac, con Cmd al posto di Ctrl: il programma se ne accorge da solo.
- La cartella dati è `~/Libreria/Application Support/WhatsApp Bot`, e il pulsante «Cartella dati» la apre comunque.

## La finestra

**Colonna sinistra**

1. **Preparazione** — la lista (numeri, link di gruppi, link di fogli Google, una riga per voce), scelta del browser, pulsante «Apri browser» e due indicatori (Browser, WhatsApp Web) che diventano verdi quando sono pronti.
2. **Messaggi** — da 1 a 9 messaggi. Se ne scrivi più di uno vengono alternati in ordine: 1, 2, 3, 1, 2, 3…

**Colonna destra**

3. **Invio** — contatori, barra di avanzamento, tempo stimato e ora di fine prevista, numero in corso, conto alla rovescia della prossima pausa, lo slider del ritmo, e i pulsanti Avvia, Prova con 1, Pausa/Riprendi, Stop.
4. **Registro** — tutto quello che fa il bot, con l'orario. Righe rosse: errori. Righe gialle: avvisi.

In alto a destra c'è lo stato: In attesa, Pronto, Invio in corso, In pausa, Completato, Fermato.

## Primo avvio

1. Apri `WhatsApp-Bot.exe`.
2. Scrivi la lista: una riga per ciascun destinatario — numero con prefisso (`+39 333 123 4567`),
   link di un gruppo (`https://chat.whatsapp.com/...`), oppure link di un Google Sheet
   (`https://docs.google.com/spreadsheets/...`). Puoi mischiarli liberamente.
3. Scegli il browser. Di solito «Automatico» va bene; se il tuo non compare, premi «Scegli…» e indica il suo file `.exe`.
4. Scrivi il messaggio, o più messaggi. Puoi andare a capo e usare emoji. Il testo si salva da solo.
5. Premi **Apri browser**. Si apre il browser con la scheda di WhatsApp Web.
   - Scansiona il QR di WhatsApp Web dal telefono: *WhatsApp → Dispositivi collegati → Collega un dispositivo*.
   - Quando i due indicatori sono verdi sei pronto.
6. Torna alla finestra del bot e premi **Prova con 1**.
7. Se va a buon fine, premi **Avvia invio**.

Se una riga della lista è un link a un Google Sheet, durante l'invio il bot apre quel foglio e si
ferma, mostrando «In attesa» nella finestra: apri la **pagina** giusta nel foglio, la scheda in
basso, e **seleziona** con il mouse le celle con i numeri (un'area continua, per esempio `A6:A140`,
anche su più colonne), poi premi **«Continua»**. L'invio riprende da lì e, quando finisce quella
parte, passa alla riga successiva della lista.

## Prova con 1

Fa tutto come l'invio normale ma si ferma dopo il primo numero. Usalo sempre la prima volta e dopo ogni aggiornamento.

### Esportare e reimportare i messaggi

Sotto ai messaggi ci sono due pulsanti.

**Esporta** salva i messaggi che hai scritto in un file di testo. Dentro, ogni messaggio comincia
con una riga `--- MESSAGGIO 1 ---`, cosi' il file resta leggibile e lo puoi anche modificare a
mano con Blocco note.

**Importa** rilegge un file di quel tipo e sostituisce i messaggi attuali. Se nel file ce ne sono
piu' di nove, tiene i primi nove.

Serve per tenersi da parte i testi che usi di piu', per passarli a qualcun altro, o per usare gli
stessi messaggi nei due programmi.

## Come scrive il messaggio

Nella sezione Invio, subito sopra lo slider del ritmo, c'e' un menu con due modi:

| Scelta | Cosa fa | Tempo per invio |
|---|---|---|
| **Come una persona** | batte il testo una lettera alla volta, con esitazioni casuali | circa 14 secondi |
| **Incolla tutto insieme** | il messaggio compare in una volta sola, come un copia e incolla | circa 8 secondi |

La prima e' quella predefinita. La seconda fa risparmiare qualche secondo a numero, che su cento
numeri sono una decina di minuti.

La scelta resta salvata e durante l'invio il menu si blocca: per cambiarla premi Stop, scegli e
riavvia.

## Quanto ci mette

Con il ritmo predefinito, circa **43 secondi a voce**. Il tempo comprende la scrittura, l'invio e la pausa prima della voce dopo.

Il ritmo si regola con lo slider **Ritmo di invio**, nella sezione Invio sopra i pulsanti. Il tasto **Default** a fianco rimette il valore consigliato (25 secondi). Lo slider imposta la pausa media tra una voce e l'altra, da 5 a 180 secondi, e sotto compare subito la stima aggiornata:

| Slider | Tempo a voce | 50 voci |
|---|---|---|
| 5 s | 20 s | 17 minuti |
| 15 s | 32 s | 27 minuti |
| **25 s** (predefinito) | **43 s** | **36 minuti** |
| 40 s | 61 s | 51 minuti |
| 60 s | 85 s | 1 ora e 11 minuti |
| 120 s | 155 s | 2 ore e 9 minuti |
| 180 s | 226 s | 3 ore e 8 minuti |

Lo slider regola insieme la pausa base, le pause extra casuali e quelle lunghe. La scrittura resta carattere per carattere con le sue esitazioni, quindi anche al minimo il messaggio non compare di colpo.

Il valore resta salvato per la volta dopo e durante l'invio lo slider si blocca: per cambiarlo premi Stop, spostalo e riavvia.

Sotto la barra di avanzamento trovi «Tempo stimato» e «Fine prevista». La stima parte dallo slider e si corregge da sola con i tempi reali dopo i primi invii, quindi all'inizio può ballare un po'.

## Durante l'invio

- **Non usare mouse e tastiera nel browser**: lo sta usando il bot.
- Il bot scrive come una persona, carattere per carattere e con qualche esitazione, poi aspetta un tempo casuale prima della voce successiva, con ogni tanto una pausa più lunga.
- **Pausa** ferma il bot dopo il messaggio in corso; «Riprendi» lo fa ripartire. La pausa vale tra una voce e l'altra, non a metà di un messaggio già in scrittura.
- **Stop** ferma l'invio. Quelle già inviate restano segnate. Dopo lo Stop puoi premere di nuovo «Avvia invio» senza chiudere il programma: il bot riparte dalle voci che mancano.
- Puoi lasciare la finestra del bot in secondo piano.

## Controllare chi ha risposto

Il bottone **«Controlla risposte»**, nella sezione Invio, scorre la stessa lista di numeri e
gruppi e dice, voce per voce, nel Registro, se ha risposto o messo una reazione a un tuo
messaggio. Non scrive e non invia nulla: apre solo le chat, una alla volta, per leggerle. Le
righe con un link a un foglio Google non sono supportate da questo controllo e vengono ignorate.

- Funziona sulla lista attuale, già fatta o no: puoi ricontrollare anche voci già inviate da tempo.
- Per i numeri, controlla anche chi è già un **contatto salvato** su WhatsApp — se la voce viene
  da una riga con un link a un Google Sheet, colora subito quella cella di **giallo ocra**, senza
  inviare niente e senza segnarla come già fatta: quando poi lancerai l'invio vero, quel numero
  verrà comunque contattato normalmente (e mandato prima, come spiegato sotto).
- Le **reazioni** (le emoji sopra un messaggio) sono la parte più delicata: se WhatsApp ha
  cambiato qualcosa nella pagina e il bot non riesce a leggerle in modo affidabile, lo scrive
  chiaramente invece di dire "nessuna reazione" per sbaglio.
- Il risultato completo resta anche in `risposte.json`, dentro la cartella dati (vedi sotto).
- Si ferma e riprende con gli stessi tasti **Pausa** e **Stop** dell'invio.

## Più messaggi a rotazione

Se scrivi più messaggi, il bot li alterna seguendo l'ordine della lista: alla prima voce il messaggio 1, alla seconda il 2, e così via. La rotazione va avanti anche se un invio fallisce.

## Avvii successivi

- Lista, browser e messaggi restano salvati.
- Premi «Apri browser»: il profilo del browser è salvato, quindi di solito WhatsApp Web è già collegato e il QR non serve.
- Premi «Avvia invio»; per le righe di tipo foglio, scegli di nuovo pagina e celle quando il bot si ferma ad aspettare.
- Le voci già fatte (celle verdi, o già in `fatti.json`) vengono saltate; le celle ocra no,
  perché segnalano solo un contatto già individuato, non un invio già avvenuto.
- Chiudendo il bot il browser resta aperto.

## Come si riconosce un invio riuscito

Per le righe con un link a un Google Sheet, il bot colora la cella dopo l'invio:

- **Cella verde** = messaggio inviato a un numero che su WhatsApp non è un contatto salvato (compare solo il numero).
- **Cella giallo ocra** = messaggio inviato a un numero che su WhatsApp **è già un contatto salvato** (compare un nome, non il numero).
- Il bot considera inviato un messaggio quando la casella di scrittura di WhatsApp si svuota, cioè quando il testo è davvero partito.
- **Cella non colorata** dopo l'esecuzione = non inviato: o per un errore (motivo nel Registro e in
  `errori.log`), oppure perché è stato saltato di proposito con l'opzione "Non inviare niente a chi
  è già un contatto" (vedi sotto).

Per numeri e gruppi scritti direttamente in lista (senza passare da un foglio) non c'è nessuna
cella da colorare: l'esito si legge solo nel Registro.

## Contatti mandati per primi

Prima di scrivere a un numero, il bot fa un giro veloce su tutti i numeri della lista (comprese le
righe di un foglio già espanse) solo per vedere chi è già un contatto salvato, senza scrivere né
inviare nulla, poi **invia prima a chi ha già un nome salvato** e dopo a tutti gli altri. Questo
giro in più allunga un po' il tempo totale, perché ogni chat viene aperta due volte (una per il
controllo, una per l'invio vero). Non si applica ai gruppi, che restano nell'ordine scritto.

Con **«Prova con 1»** questo giro viene saltato, per non rallentare la prova: manda alla prima voce
della lista così com'è.

Questo ordinamento vale solo se "Numeri già nella tua rubrica" è impostato su **«Manda anche a chi
è già un contatto»** (vedi sotto); se è su «Non inviare niente a chi è già un contatto», questo giro
serve solo a decidere chi saltare, non in che ordine mandare.

## Numeri già nella tua rubrica

Il menu "Numeri già nella tua rubrica" (sezione Preparazione) decide cosa fare quando un numero
risulta già salvato come contatto:

- **Manda anche a chi è già un contatto** (opzione di sempre): il bot gli scrive comunque il
  messaggio e colora la cella di giallo ocra invece che verde, così si distingue a colpo d'occhio.
- **Non inviare niente a chi è già un contatto**: il bot apre la chat, vede che è già un contatto
  salvato, non scrive e non invia nulla, e passa al numero successivo. Lo segnala nel Registro
  ("saltato, ... è già un contatto salvato"). La cella di quella riga **non viene colorata** e il
  numero non viene segnato come fatto: se in futuro rimetti questa opzione su "Manda", quel numero
  verrà di nuovo considerato da inviare.

## Il colore della cella

Per le righe con un link a un Google Sheet, il bot usa lo stesso verde (o lo stesso ocra) che hai
già nel foglio: legge il colore di una delle celle già colorate della selezione e cerca quella
tinta nella tavolozza del secchiello, separatamente per ciascuno dei due colori.

Conviene quindi che nella selezione ci sia **almeno una cella già colorata a mano** per ciascun
colore, che serve da riferimento. Se non ce n'è, usa un verde chiaro oppure un giallo ocra
standard.

Se il secchiello non si trova, il bot prova a copiare il formato da una cella già dello stesso
colore con `Ctrl+C` e poi `Ctrl+Alt+V`, che incolla solo il formato.

## Formato delle righe

Ogni riga della lista è letta e classificata così:

1. Se comincia con `https://chat.whatsapp.com/` → **gruppo**.
2. Se comincia con `https://docs.google.com/spreadsheets/` → **foglio Google**.
3. Altrimenti, viene letta come **numero**.

I numeri **devono avere il prefisso internazionale**. Sono accettate due forme:

| Scrittura | Esito |
|---|---|
| `+39 333 123 4567` | valido |
| `0039 333 1234567` | valido |
| `+1 727 286 9242` | valido (altro Paese) |
| `333 123 4567` | **errore**: manca il prefisso |
| `3331234567` | **errore**: manca il prefisso |
| `393331234567` | **errore**: manca il `+` o lo `00` |

Spazi, punti, trattini e parentesi non danno problemi: contano solo le cifre e il prefisso.

Il bot **non aggiunge più il +39 da solo**. Una riga non riconosciuta come numero, gruppo o foglio
viene scartata, scritta in rosso nel Registro con il motivo e registrata in `errori.log`. Non viene
inviato nulla per quella riga.

## Aggiornamenti

All'avvio il programma controlla da solo se su GitHub c'è una versione più recente di quella che hai.

Se c'è, compare una finestrella con la tua versione, quella nuova e le note della release, e due pulsanti:

- **Più tardi** chiude l'avviso e non cambia niente.
- **Vai al download** apre nel browser la pagina della release, da cui scarichi il nuovo file `.exe` come descritto sopra.

Il nuovo file sostituisce il vecchio: basta cancellare quello di prima. Impostazioni, messaggi e numeri già inviati restano, perché stanno nella cartella dati e non dentro il programma.

Se non c'è connessione, o GitHub non risponde, non succede nulla e non compare nessun errore.

Di norma viene segnalata solo una versione **definitiva** (non le beta). Nella finestrella
d'aiuto (il **«?»** in alto a destra) c'è l'interruttore **«Beta tester»**: attivandolo, l'avviso
di aggiornamento comincia a comparire anche quando esce una nuova versione beta, non solo per
quelle definitive. Resta spento di default.

## Dove sono i dati del programma

Il pulsante **Cartella dati**, in alto a destra del riquadro Registro accanto a «Pulisci», apre:

```
C:\Users\TUONOME\AppData\Roaming\WhatsApp Bot
```

| File | Contenuto |
|---|---|
| `settings.json` | link, browser e messaggi salvati |
| `fatti.json` | numeri e gruppi già inviati, evita i doppioni |
| `errori.log` | problemi avvenuti durante l'invio |
| `diagnostica.txt` | scritto solo se il bot non trova il secchiello del colore |
| `risposte.json` | risultato dell'ultimo «Controlla risposte»: chi ha risposto o reagito |
| `profilo-browser` | sessione del browser, accessi a Google e WhatsApp |

Per ripartire da zero: chiudi il programma, cancella `fatti.json` e togli il verde dalle celle.

## Se qualcosa non va

Per qualsiasi problema, scrivimi su Telegram: **https://t.me/L1n34**

Lo trovi anche dentro il programma: il tasto tondo **?** in alto a destra, sotto il pulsante di chiusura della finestra, apre i contatti con il collegamento diretto.

| Messaggio | Cosa fare |
|---|---|
| Non riesco a collegarmi al browser | Chiudi tutte le finestre di quel browser e premi di nuovo «Apri browser» |
| Un indicatore resta spento | Browser: non collegato. WhatsApp Web: manca il QR o la scheda non è aperta |
| Nessuna riga valida da inviare nella lista | La lista è vuota, oppure tutte le righe sono doppioni o già fatte |
| chat di gruppo non aperta (link non valido, o non sei membro del gruppo?) | Controlla che il link del gruppo sia corretto e che tu ne faccia già parte |
| nessun foglio Google indicato per l'estrazione | Nel riquadro "Per i gruppi", con «Estrai numeri su foglio Google» selezionato, incolla il link del foglio dove scrivere |
| cella di partenza non riconosciuta nel foglio | Quando il bot si ferma per l'estrazione, seleziona con il mouse **una singola cella** (non un'area, non righe o colonne intere) nel foglio, poi premi «Continua» |
| non trovo il pannello "Info gruppo" | La pagina di WhatsApp Web potrebbe essere cambiata, oppure il gruppo non si è aperto bene: riprova, e se continua segnalamelo su Telegram |
| Selezione non riconosciuta | Dentro il foglio aperto per una riga di tipo foglio, seleziona un'area di celle, non righe o colonne intere |
| manca il prefisso internazionale | Il numero va scritto `+39 …` oppure `0039 …` |
| chat non aperta | Il numero non risulta su WhatsApp. Controlla la riga indicata |
| il messaggio non risulta inviato: la casella è ancora piena | WhatsApp non ha accettato l'invio, di solito per lentezza o per un avviso a schermo. Guarda la scheda di WhatsApp Web e chiudi eventuali finestre |
| il testo non è finito nella casella del messaggio | Succede se hai usato mouse o tastiera mentre il bot lavorava |
| non riesco a spostarmi sulla cella X nel foglio | La scheda del foglio ha perso il fuoco. Lascia stare il browser mentre lavora |
| non trovo il secchiello del colore | Di solito succede se la finestra del browser è molto stretta o se la pagina ha lo zoom molto alto, perché la toolbar di Sheets si comprime e nasconde il secchiello. Allarga la finestra del browser e metti lo zoom a 100% (Ctrl+0). Se succede comunque: il foglio potrebbe essere in sola lettura, oppure la barra è cambiata. Il bot salva l'elenco dei pulsanti in `diagnostica.txt`: mandamelo su Telegram |
| Lettura colori non disponibile | Il bot non riesce a leggere i colori e evita i doppioni solo con `fatti.json`, quindi non riconosce le celle colorate a mano |
| Messaggio inviato ma cella non verde | La voce è comunque in `fatti.json` e non viene rimandata. Colora la cella a mano |

Se il bot si ferma su qualcosa di non previsto, mandami uno screen della finestra su Telegram.

## Tutorial

La prima volta che apri il programma parte da solo un tutorial: evidenzia un blocco per volta e
spiega in due righe a cosa serve. Si gira con **Avanti** e **Indietro**, si chiude con **Salta**,
**Fine** o il tasto Esc.

Dopo la prima volta non compare piu'. Per rivederlo: tasto **?** in alto a destra, poi
**Rivedi il tutorial**.
