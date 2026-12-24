---
name: tailor
description: Prepara il pacchetto di candidatura per un'offerta del database (CV su misura in PDF, cover letter in PDF, risposte ATS, messaggi di outreach, report di compatibilità). Usala quando l'utente scrive /tailor <id> o chiede di preparare/adattare il CV per un'offerta.
argument-hint: "<id offerta> [altri id...]"
allowed-tools: Read, Write, Edit, Glob, Grep, Bash(uv run jobhunt-jobs:*), Bash(uv run jobhunt-cv:*), Bash(ls:*), Bash(cat:*)
---

<!-- Funziona con qualsiasi CLI agente (Claude Code, Codex, Gemini): niente funzioni specifiche di una sola. -->

# /tailor — pacchetto di candidatura per un'offerta

Offerte richieste: $ARGUMENTS

Il lavoro è semi-automatico: prepari tutto, **l'utente rilegge e invia**. Non inviare mai
candidature, messaggi o email, non compilare moduli online, non accedere a LinkedIn.

## Dove sono i file

Esegui per prima cosa `uv run jobhunt-jobs where`: stampa in JSON la cartella dei dati
dell'utente (`home`), il profilo (`master`) e le preferenze (`settings`). Da qui in poi
`HOME/...` è un percorso dentro quella cartella (per l'utente originale coincide con il progetto).
I comandi `uv run ...` si lanciano dalla cartella del progetto, quella in cui sei avviato.

## Regole che non si discutono

1. **Mai inventare.** Ogni fatto, skill e numero viene da `HOME/cv/master/master_profile.yaml`.
   Se l'annuncio chiede qualcosa che il master non ha, è una *lacuna*: va nel report, non nel CV.
   Si può riformulare con le parole dell'annuncio solo ciò che è già vero.
2. **Numeri riservati.** Le metriche con `confidential: true` (e le varianti `full`) non si usano,
   a meno che l'utente non abbia detto in chat che l'azienda ha dato l'ok. Quindi niente
   `--allow-confidential` di default.
3. **Lingua.** Il report e i messaggi all'utente sono in italiano. CV, lettera, risposte e outreach
   seguono `cv_language` in `HOME/settings.json`:
   - `it`: tutto in italiano; `en`: tutto in inglese;
   - `auto` o assente: in italiano se l'annuncio è in italiano, altrimenti in inglese. Se l'annuncio
     è in un'altra lingua che l'utente parla (`languages`), lettera e risposte in quella lingua e il
     CV in inglese.
   Scrivi nel report la lingua scelta. Tradurre non è inventare: stessi fatti e stessi numeri del
   master, senza aggiungere né gonfiare niente.
4. **Niente prima persona nel CV** (né "I", né "my"). Nella lettera e nei messaggi sì.
5. I file restano in `HOME/output/`: contengono dati personali. Non toccare file fuori da `HOME`
   e dalla cartella del progetto.

## Procedura (per ogni id, uno alla volta)

### 1. Cartella e annuncio
- Senza id: `uv run jobhunt-jobs list --status shortlisted`, poi `list` senza filtri, e chiedi quale.
- `uv run jobhunt-jobs prepare <id>` stampa la cartella `DIR`. Se esiste già un pacchetto,
  aggiornalo invece di ripartire da zero.
- Leggi `DIR/job.md`. Se dice **DESCRIZIONE ASSENTE** (annunci LinkedIn), chiedi all'utente di
  incollare il testo in `job.md` (o in chat, e lo salvi tu). Non lavorare alla cieca.

### 2. Leggi il materiale
- `HOME/cv/master/master_profile.yaml` tutto: STAR, `cv_bullets` (safe / tech), skill,
  `summary_fragments`, `application_facts`, `interview_story`.
- Il CV base più vicino al ruolo tra i file in `HOME/cv/master/profiles/` (es. `base.yaml`,
  `ai_eng.yaml`): parti da lì e riordina.
- `HOME/settings.json`: ruoli cercati, lingue parlate, settori preferiti, anno di inizio.

### 3. Analisi (prima di scrivere)
Ricava dall'annuncio:
- requisiti **obbligatori** e **preferenziali**, e per ognuno l'evidenza nel master (id dell'item)
  oppure "lacuna";
- le parole chiave esatte dell'annuncio che puoi usare con onestà (servono per i filtri ATS);
- cosa fa il team e un dettaglio concreto per agganciare lettera e outreach;
- **segnali d'allarme**: lingua richiesta che l'utente non parla (confronta con `languages` del
  master); anni di esperienza; obbligo di essere iscritti all'università *durante* il tirocinio
  (confronta con `application_facts.graduation` ed `earliest_start`); visto (vedi
  `application_facts.work_authorization`); date di inizio o durata incompatibili; tirocinio non pagato.

Se c'è un segnale bloccante, fermati: spiega in due righe e chiedi se procedere.

### 4. CV → `DIR/cv_spec.yaml`
Stesso formato dei file in `HOME/cv/master/profiles/` (riferimenti per id, il generatore rifiuta il resto).
- **Summary** su misura (al massimo circa 60 parole): chi è, la prova più forte per *questo*
  ruolo, la disponibilità (`summary_fragments.availability`: internship o graduate_junior). Solo
  numeri presenti nel master.
- **Bullet**: metti per primi i più pertinenti; scegli `variant: tech` per ruoli molto tecnici,
  `safe` (default) per gli altri; togli quelli deboli per questo ruolo; aggiungi altri item per id se
  servono (qualunque item del master, anche della formazione).
- **Riformulare** con `{item: <id>, text: "..."}` solo per usare il lessico dell'annuncio: stessi
  fatti, nessun numero nuovo, verbo d'azione in testa, al massimo 2 righe.
- **Skill**: gruppi riordinati con prima le parole chiave dell'annuncio; solo skill del master.
- **CV in una lingua diversa da quella del master** (il master è in inglese e il CV in italiano, o
  il contrario): metti `lang: it` (o `en`) in cima allo spec. Il generatore scrive da solo date
  ("set 2024 – in corso"), lingue ("Inglese (C1)"), "Esami principali", "Tesi" e i titoli di
  default. Tu scrivi nella lingua del CV `summary`, `summary_title`, il `title` di ogni sezione
  (Esperienza, Formazione, Progetti, Competenze), le `label` dei gruppi di skill, e ogni bullet come
  `{item: <id>, text: "..."}`. Per tradurre il titolo di un'esperienza o di una laurea, o la città,
  aggiungi `title:` o `location:` alla voce (`- id: msc` + `title: Laurea magistrale in ...`); per la
  città nell'intestazione `header_location:` in cima allo spec (vale anche in `letter.yaml`). Le skill
  restano scritte come nel master (i nomi degli strumenti non si traducono). Nei bullet in italiano
  niente prima persona né terza ("Ha trasformato"): participio o sostantivo in testa
  ("Trasformati i notebook…", "Gestione di…").
- Compila: `uv run jobhunt-cv build DIR/cv_spec.yaml --out DIR`
  - exit 2 → correggi lo spec secondo gli errori stampati;
  - exit 3 → più di una pagina: togli un bullet o accorcia;
  - ripeti finché esce con 0.

### 5. Cover letter → `DIR/letter.yaml`
```yaml
company: <nome come nell'annuncio>
role: <titolo esatto>
address: <città, paese>          # facoltativo
recipient: Hiring Team           # o il nome, solo se è scritto nell'annuncio
lang: en                         # it per una lettera in italiano: data, saluto e firma in italiano
paragraphs:
  - ...
closing: "Kind regards,"         # facoltativo: con lang it è "Cordiali saluti,"
```
Da 3 a 4 paragrafi, idealmente 250–330 parole:
1. aggancio concreto all'azienda o al team (un fatto dall'annuncio) e perché questo ruolo;
2. la storia STAR più pertinente, raccontata con i dettagli veri;
3. una seconda prova collegata ai loro requisiti (un'altra storia STAR del master);
4. logistica (inizio, durata, trasferimento e lingue da `application_facts`) e invito al colloquio.

Evita le formule da modello ("I am writing to express my interest", "passionate", "dynamic
environment", "I believe I would be a great fit"; in italiano "Con la presente", "spiccate doti",
"ambiente dinamico", "mi ritengo la persona giusta") e le lodi generiche all'azienda.
Compila: `uv run jobhunt-cv letter DIR/letter.yaml --job DIR/job.md` (exit 2 = numeri non
verificati o riservati: correggi; exit 3 = più di una pagina).

### 6. Risposte ATS → `DIR/answers.md`
Risposte pronte da incollare, nella lingua della regola 3, ognuna sotto un titolo `## ...` (la dashboard mette un
pulsante Copia per ogni titolo). Le note per l'utente vanno su righe che iniziano con `>`: si
vedono ma non vengono copiate. Stessa regola per `outreach.md`.
- Why this company? (al massimo 100 parole) · Why this role? (al massimo 100 parole)
- A project you are proud of (STAR, al massimo 150 parole)
- Start date, duration, relocation, notice period, languages, work authorization, salary
  expectations: da `application_facts`. Un valore `TODO` diventa `[DA COMPLETARE: ...]`;
  **mai inventare** la cittadinanza o lo stipendio.
  - Work authorization: usa la voce di `work_authorization` del paese dell'offerta (eu_eea,
    switzerland, uk, other).
  - Stipendio: usa `salary_expectation`. Se l'annuncio indica una cifra, non chiedere di più. Se il
    modulo obbliga a scrivere un numero, lascia `[DA COMPLETARE: ...]` e segnalalo nel report.
- Links: LinkedIn e GitHub da `personal`.
- Ogni domanda o richiesta esplicita dell'annuncio (es. "include a link to a project").

### 7. Outreach → `DIR/outreach.md`
- **Chi cercare**: ruoli (recruiter, talent acquisition, team lead del team) e una stringa di
  ricerca LinkedIn, es. `"Bosch" "talent acquisition" Sweden`. **Mai inventare nomi.**
- Nota di collegamento LinkedIn: al massimo 300 caratteri (conta).
- Messaggio dopo il collegamento: al massimo 120 parole, un dettaglio concreto dell'annuncio, una
  prova, una domanda precisa.
- Variante email breve per un indirizzo trovato dall'utente.

### 8. Report → `DIR/report.md` (in italiano)
- Sintesi: il punteggio dell'app (`score` nel database) e se regge. L'utente vede **un solo
  numero**: non dare un tuo voto da 0 a 100. Scrivi "Il punteggio 72 regge perché..." oppure "Il
  punteggio 72 è troppo alto (o basso) perché...", con il motivo concreto preso dall'annuncio
  (iscrizione obbligatoria, anni chiesti, visto, ruolo diverso da quello che dice il titolo...).
  Il punteggio misura quanto l'offerta è *realistica* per l'utente: affinità del ruolo **e**
  possibilità concreta di ottenerla (visto, requisiti, date).
- Se il punteggio non regge, aggiungi una riga a `HOME/data/score_feedback.jsonl` (crea il file se
  manca; una riga JSON per offerta, mai riscrivere quelle già presenti):
  `{"id": <id>, "date": "AAAA-MM-GG", "score": <punteggio dell'app>, "fair": <dove dovrebbe stare, 0-100>, "why": "<motivo in una frase>"}`.
  Serve solo a ritarare le regole dell'app, l'utente non lo vede nell'elenco.
- Tabella requisito → evidenza (id) / lacuna.
- Lacune e come gestirle con onestà (lettera, colloquio, progetto del portfolio).
- Segnali d'allarme.
- Parole chiave dell'annuncio coperte e mancanti nel CV.
- Storie da preparare per il colloquio (`interview_story` degli item usati).
- Checklist prima di inviare: rileggere i PDF, completare i `[DA COMPLETARE]`, link di candidatura.

### 9. Controllo e stato
- `uv run jobhunt-cv ground DIR/answers.md DIR/outreach.md --job DIR/job.md` e correggi finché è OK.
- `uv run jobhunt-jobs set <id> prepared --note "pacchetto pronto"`.

### 10. Messaggio finale all'utente (italiano, breve)
Cartella, le scelte principali (cosa hai messo in evidenza e perché), segnali d'allarme, cosa resta
da completare o decidere all'utente. Ricorda che l'invio spetta all'utente; dopo l'invio:
`uv run jobhunt-jobs set <id> applied`.
