# jobhunt web: piano

Una versione di jobhunt che si condivide con un link e funziona anche dal telefono.
Per chi lo usa è gratis e non richiede di installare niente né di creare chiavi.
L'AI la paga chi gestisce il sito: pochi euro al mese, con tetti fissi. Il resto (sito, login, database, raccolta
notturna) sta nei piani gratuiti di Cloudflare e GitHub.
È anche il progetto GenAI/RAG del portfolio: un LLM dentro un prodotto vero, usato da persone vere.
La versione locale resta com'è, per chi usa un abbonamento (Claude Pro, ChatGPT Plus) o un modello locale.

## Decisioni

18 dicembre 2026:
- **Stessa repo**: un solo progetto jobhunt, versione locale e versione web.
- **Prima versione**: pacchetto completo, come in locale: CV, lettera, risposte ai moduli, outreach, report.
- **Dopo**: AI Scout (RAG sul calcio) resta in programma.

19 dicembre 2026 (sostituiscono "Gemini con la chiave di ciascuno"):
- **Nessuna chiave agli utenti.** Una sola chiave API, dell'amministratore, chiusa nei segreti di un Cloudflare
  Worker. Gli utenti non vedono né la chiave né Cloudflare. Incollare una chiave nel browser e installare Ollama
  sono stati scartati: troppo difficili e rischiosi per un utente normale.
- **Un solo sistema multi-utente, aperto per gradi**: prima solo l'amministratore, poi gli amici con un invito,
  un giorno forse tutti. Stesso codice in tutte e tre le tappe; cambia solo chi è nella lista (vedi "Percorso").
- **Login fatto da noi nel Worker**: "Accedi con Google" più link d'invito personali. Scartato Cloudflare Access:
  non ha i link d'invito, è gratis solo fino a 50 utenti e potrebbe chiedere una carta. Condizione: sicurezza
  trattata come requisito, con le regole e i test della sezione "Sicurezza del login".
- **Controllo completo dei consumi** da parte dell'amministratore: registro di ogni richiesta, pagina Admin,
  limiti in euro (non in numero di candidature), credito prepagato dal fornitore come ultima rete.
- **Modello**: uno economico via API (classe Haiku 5.5, gpt-6-luna o Gemini Flash-Lite a pagamento), scelto con
  una prova breve all'inizio della fase 2. Costo stimato: circa 1-2 € al mese per un gruppo che prepara
  300 pacchetti.
- **Zero euro per chi vuole**: la versione locale con un abbonamento o con un modello locale (Ollama), per chi è
  pratico.

## Percorso

| Tappa | Chi entra | Cosa si aggiunge | Quando si passa alla successiva |
|---|---|---|---|
| 1. Solo admin | la sua email Google, nessun altro | niente: è già multi-utente | 1-2 settimane d'uso reale dal telefono senza problemi; consumi misurati |
| 2. Amici | chi riceve un link d'invito dall'Admin | link d'invito, budget per persona tarati sui consumi veri | il gruppo lo usa senza aiuto; nessun problema di sicurezza aperto |
| 3. Tutti | iscrizione libera, con limiti | informativa privacy, condizioni d'uso, regole su chi paga | solo se l'idea piace |

Mai codice "solo per me" da riscrivere dopo: niente chiavi nel codice, ogni dato ha il suo utente fin dal primo
giorno.

## Come funziona

```
GitHub Actions, ogni notte        Cloudflare Worker (gratis)              Browser di ciascuno
--------------------------        ------------------------------------    ---------------------------
raccolta offerte (Python)   --->  login: Google + link d'invito    <-->   punteggio con le sue preferenze
regole: settore, paese, lingua    sessioni, utenti, inviti (D1)           profilo, candidature (IndexedDB)
[fase 3] requisiti estratti       sito e offerte, solo dopo il login      ricerca nel profilo, verifica, PDF
con un modello piccolo su CPU     [fase 2] gateway AI: chiave segreta,
                                  budget, registro consumi, Admin
                                               |
                                               v
                                  API del modello (a pagamento)
```

- **Un solo pezzo di server: il Worker.** Serve il sito (file statici), controlla il login prima di ogni pagina e
  di ogni file di offerte, e dalla fase 2 fa da gateway per l'AI. Ciò che è personale (CV, profilo, preferenze,
  candidature) resta nel browser di chi lo usa. Al Worker passano solo i pezzi di profilo che servono a quella
  richiesta: li inoltra al modello e non li salva. Salva solo chi, quando, token e costo.
- **Gateway**: tutta l'app chiama una funzione sola (`llm.scrivi(prompt, schema)`). Il Worker sceglie il modello,
  traduce la richiesta nel formato del fornitore, riprova sugli errori e misura i consumi. Cambiare modello o
  fornitore significa cambiare il Worker, non l'app.
- **Stessa interfaccia.** Le pagine di `web/` parlano con i dati attraverso un livello unico: in locale chiamano il
  server Hono, sul sito chiamano un archivio nel browser.
- **Hosting**: Cloudflare Workers con file statici, indirizzo gratuito `*.workers.dev` (un dominio proprio è
  facoltativo, ~10 €/anno). La raccolta notturna resta su GitHub Actions e pubblica con `wrangler deploy` usando un
  token Cloudflare salvato nei Secrets della repo.

### Costi dell'infrastruttura

Limiti dei piani gratuiti da ricontrollare quando si attivano.

| Pezzo | Servizio | Costo |
|---|---|---|
| Sito e offerte | Cloudflare Workers, file statici | 0 € |
| Login, Admin, gateway | Cloudflare Worker (~100.000 richieste al giorno) | 0 € |
| Utenti, inviti, sessioni, registro | Cloudflare D1 | 0 € |
| Accedi con Google | Google Identity Services | 0 € |
| Raccolta notturna e deploy | GitHub Actions (repo pubblica) | 0 € |
| AI | API del modello scelto | ~1-2 €/mese, con tetti |

## Sicurezza del login

Il login lo scriviamo noi, quindi la sicurezza è un requisito con i suoi test, non un dettaglio.

### Principi
- **Niente password.** L'identità la garantisce Google; i link d'invito sono biglietti d'ingresso. Non c'è niente
  da rubare dal nostro database che permetta di entrare.
- **Niente crittografia fatta in casa.** La firma di Google la verifica `jose`, libreria standard e diffusa; i
  numeri casuali vengono da `crypto.getRandomValues`, gli hash da `crypto.subtle` (SHA-256).
- **Tutto chiuso per default.** Il Worker controlla la sessione prima di qualsiasi risposta. Senza sessione sono
  raggiungibili solo la pagina di login e gli indirizzi `/auth/*`. Le offerte e l'app passano dal controllo come
  il resto.
- **Danno massimo limitato.** I dati personali stanno nel browser di ciascuno, non sul server. Anche con un
  accesso rubato si arriva alle offerte (pubbliche in origine) e al budget AI di quella persona, che ha un tetto.

### Accedi con Google
1. Il browser mostra il pulsante di Google Identity Services e riceve un ID token (un JWT firmato da Google).
2. Lo manda al Worker con una POST a `/auth/google`.
3. Il Worker lo accetta solo se:
   - la firma è valida con le chiavi pubbliche di Google;
   - `iss` è `accounts.google.com` o `https://accounts.google.com`;
   - `aud` è il nostro client ID;
   - non è scaduto;
   - `email_verified` è vero.
4. L'utente si riconosce dal `sub` di Google (fisso), non dall'email (può cambiare). Entra solo se è nella tabella
   utenti ed è attivo.

### Link d'invito
- **Creazione.** L'Admin crea l'invito per una persona: 32 byte casuali, mandati nel link. Nel database finisce solo
  il loro hash SHA-256, così chi leggesse il database non avrebbe link funzionanti.
- **Uso.** Il link vale **una volta sola**, scade dopo 7 giorni e si revoca dall'Admin. Il consumo è atomico, una
  sola query del tipo `UPDATE ... WHERE usato IS NULL AND scadenza > adesso`: due clic contemporanei non lo usano
  due volte.
- **Dopo il primo clic** si apre la sessione su quel dispositivo e l'indirizzo si ripulisce subito. La pagina
  propone di collegare l'account Google, per entrare anche da altri dispositivi. Chi non vuole Google riceve un
  nuovo link dall'Admin per ogni dispositivo.

### Sessioni
- **Identificativo.** È un valore casuale di 32 byte, non un JWT, e nel database ne finisce solo l'hash.
- **Revoca.** Bloccare una persona cancella tutte le sue sessioni e ha effetto subito.
- **Cookie.** Si chiama `__Host-session`, con `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`.
- **Durata.** 30 giorni; a ogni login nasce un identificativo nuovo. Il logout cancella la sessione sul server.

### Difese del Worker
- **Richieste da altri siti (CSRF).** Ogni POST, PUT o DELETE deve avere l'`Origin` del nostro sito e corpo JSON.
  Il cookie `SameSite=Lax` aggiunge una seconda barriera.
- **Admin.** Il ruolo si controlla sul server a ogni richiesta; nascondere i pulsanti non basta.
- **Tentativi ripetuti.** Login e inviti hanno un limite di tentativi per indirizzo IP. Indovinare un invito da 32
  byte resta comunque impossibile.
- **Intestazioni di sicurezza:**
  - CSP stretta: script solo nostri e di `accounts.google.com/gsi/client`, `frame-ancestors 'none'`;
  - `Referrer-Policy: no-referrer`, così il link d'invito non esce verso altri siti;
  - HSTS e `X-Content-Type-Options: nosniff`.
- **Testi delle offerte.** Vengono da siti esterni: si mostrano sempre come testo, mai come HTML
  (niente `dangerouslySetInnerHTML`), per non aprire la porta a script iniettati.
- **Registro di sicurezza.** Restano registrati login riusciti e falliti, inviti creati, usati e revocati, e le
  azioni dell'Admin. Mai token o cookie.

### Segreti
- **Dove stanno.** Chiave AI e segreti del Worker si salvano solo con `wrangler secret put`; in locale vanno in
  `.dev.vars`, che git ignora. Il client ID di Google è pubblico per natura e può stare nel codice.
- **Controlli su GitHub.** Secret scanning e push protection attivi sulla repo (pubblica), Dependabot per le
  dipendenze.
- **Token di deploy.** Il token Cloudflare per GitHub Actions ha solo i permessi di deploy di questo Worker.

### Test obbligatori (prima di andare online)
Ogni caso deve essere respinto, con un test automatico:

| Area | Casi |
|---|---|
| Google | token con firma falsa, `aud` sbagliato, `iss` sbagliato, scaduto, email non verificata, utente non in lista, utente bloccato |
| Inviti | link già usato, scaduto, revocato, modificato, due clic contemporanei |
| Sessioni | cookie mancante, inventato, scaduto, di un utente bloccato |
| Richieste | POST da un'altra origine, utente normale che chiama gli indirizzi Admin, file di offerte senza login |

Poi una revisione di sicurezza del codice e un controllo a mano con gli strumenti del browser: cookie, intestazioni,
pagine raggiungibili senza login.

## Controllo dei consumi

| Livello | Cosa fa |
|---|---|
| Accesso | utenti ammessi uno per uno (Google o invito). Bloccare una persona chiude subito tutte le sue sessioni. |
| Registro | ogni richiesta: utente, ora, token in ingresso e in uscita, costo. Mai il testo dei CV. |
| Budget per persona | in euro al mese (es. 1 € ≈ 250-300 pacchetti con un modello economico), modificabile persona per persona. |
| Budget totale | tetto mensile (es. 10 €): raggiunto quello, l'AI si ferma per tutti fino al mese dopo. |
| Freno anti-abuso | massimo di richieste all'ora, per fermare script o account rubati, non l'uso normale. |
| Pagina Admin | consumi per persona e totali, credito rimasto, inviti, pulsanti per bloccare, cambiare limiti, fermare tutto. |
| Fornitore | chiave dedicata solo a questa app, credito prepagato: non si spende più di quanto caricato. |

Nella fase di studio (amministratore e amici) i tetti restano bassi; i limiti definitivi si decidono guardando i
consumi veri nella pagina Admin.

## Fasi

Ogni fase finisce con qualcosa di condivisibile.

### 1. Offerte, solo per l'admin
- Workflow GitHub Actions notturno: `jobhunt-jobs collect` sulle bacheche aziendali (ATS); JobSpy da provare
  (LinkedIn e Indeed bloccano spesso i server). Esporta `index.json` senza descrizioni e un file per offerta
  (oggi 1101 offerte, ~5 MB di descrizioni: si caricano solo quando apri l'offerta).
- Punteggio riscritto in TypeScript, controllato offerta per offerta contro `score.py` sugli stessi dati.
- Archivio nel browser (IndexedDB): preferenze, smistamento, candidature. Esporta e importa in un file.
- Grafica per telefono: barra di navigazione in basso, liste al posto delle tabelle.
- Worker con login Google, sessioni e tabella utenti in D1, con dentro solo l'admin. Test di sicurezza della
  sezione dedicata. Deploy automatico a ogni raccolta.
- Nessuna AI in questa fase.
- Fatto: `.github/workflows/nightly.yml` raccoglie ogni notte con `collect --everyone` (tutti i ruoli e i settori,
  nessun `settings.json`), esporta i file e, quando ci sono i secret Cloudflare, pubblica. Il database delle
  offerte passa da una notte all'altra nella cache di GitHub Actions (non nella repo pubblica, non come artifact
  pubblico). `.github/workflows/test.yml` lancia tutti i test a ogni PR.

### 2. Profilo con l'AI, poi gli amici
- Worker gateway: chiave segreta, adattatore per il modello scelto, nuovi tentativi, registro in D1.
- Budget per persona e totale, freno anti-abuso, pagina Admin.
- Scelta del modello: prova breve (un pomeriggio) di 2-3 modelli economici sullo stesso CV e sulle stesse offerte.
- CV in PDF letto nel browser (pdf.js) → profilo strutturato con output JSON a schema fisso, poi l'intervista
  scritta per completarlo. Stesse regole di `/onboard`: niente inventato, i buchi restano TODO.
- Editor del profilo per correggere a mano.
- Link d'invito, con i loro test; poi si invitano gli amici.

### 3. RAG e pacchetto completo
- Il profilo diviso in pezzi (bullet con il loro contesto) con i loro embedding, calcolati nel browser da un
  modello di embedding piccolo: gratis e privati.
- Per ogni offerta: i pezzi più pertinenti (ricerca per similarità + BM25, fuse con RRF) → l'LLM sceglie e
  riformula solo quelli, citando l'id di ognuno → controllo anti-invenzione (numeri, competenze, id: `ground.py` e
  `select.py` in TS) → nuovo tentativo o testo originale.
- Requisiti delle offerte estratti di notte su GitHub con un modello piccolo su CPU, con citazione della frase
  dell'annuncio controllata dal codice. Dà a tutti l'anteprima "cosa chiedono / cosa ti manca" su ogni offerta e
  toglie una chiamata per pacchetto. In alternativa, più semplice: il Worker salva i requisiti la prima volta che
  servono.
- Pacchetto: CV di una pagina (stesso stile del LaTeX, generato in PDF nel browser), lettera, risposte ai moduli,
  messaggi di outreach, report di compatibilità con i punti scoperti.

### 4. Valutazioni e vetrina
- Set di prova con il profilo di esempio e offerte reali salvate: quanto il retrieval trova i pezzi giusti
  (recall@k, MRR; vettori contro BM25 contro ibrido), quante violazioni blocca il controllo, giudizio di un LLM su
  una griglia fissa validato con voti umani.
- Confronto breve tra 2-3 modelli (API economici e uno locale): qualità, tempo, costo. Una sezione del README, non
  un progetto a parte.
- Demo con il profilo di esempio, pagina "Come funziona", README per il portfolio.

## Un giorno aperto a tutti

Non si costruisce ora, ma le scelte di oggi non devono impedirlo.

- **Resta uguale**: Worker, login, sessioni, registro consumi, budget per persona, dati personali nel browser.
- **Cambia l'accesso**: iscrizione libera con Google al posto della lista, con budget gratuito piccolo per i nuovi.
- **Cambia chi paga**: crediti a pagamento o la propria chiave per chi usa molto. Da decidere solo se l'idea piace.
- **Obblighi in più**: informativa privacy vera (si trattano CV di sconosciuti), condizioni d'uso, verifica che le
  bacheche consentano di ripubblicare le offerte, una revisione di sicurezza esterna.

## Rischi e avvertenze

- **Login fatto da noi**: un errore nel codice di sicurezza aprirebbe il sito. Si riduce con le regole e i test
  della sezione "Sicurezza del login" e con la revisione prima di ogni tappa.
- **Gemini gratuito non si può usare con la chiave centrale**: i termini di Google AI Studio (in vigore dal 23
  marzo 2026) consentono solo i servizi a pagamento a chi offre un'app a utenti di UE, Svizzera o Regno Unito.
  Con la fatturazione attiva Google non usa i dati per migliorare i prodotti.
- **Spesa**: Google fattura a consumo e i budget di Google Cloud sono avvisi, non blocchi. Con Gemini i tetti del
  Worker sono l'unica vera protezione; con Anthropic e OpenAI c'è anche il credito prepagato.
- **Privacy**: i pezzi di CV passano dal Worker e dal fornitore (le API a pagamento non li usano per addestrare).
  Va scritto chiaramente agli amici prima che lo usino.
- **LinkedIn e Indeed**: probabile che dai server di GitHub restino fuori; restano le ~100 bacheche aziendali.
- **Lavori notturni**: GitHub li sospende dopo 60 giorni senza attività nella repo; l'orario di partenza non è preciso.
- **Dati su un solo dispositivo**: telefono e computer non si sincronizzano da soli (esporta/importa).
