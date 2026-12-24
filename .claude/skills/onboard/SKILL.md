---
name: onboard
description: Costruisce o completa il profilo dell'utente (master profile, CV base, preferenze di ricerca) dal CV caricato e dalle risposte all'intervista. Usala quando l'utente scrive /onboard o la dashboard avvia l'onboarding.
allowed-tools: Read, Write, Edit, Glob, Grep, Bash(uv run jobhunt-jobs:*), Bash(uv run jobhunt-cv:*), Bash(ls:*), Bash(cat:*)
---

<!-- Funziona con qualsiasi CLI agente (Claude Code, Codex, Gemini): niente funzioni specifiche di una sola. -->

# /onboard: il profilo dell'utente, dal CV e dall'intervista

Sei di solito avviato dalla dashboard, senza poter fare domande in chat. L'intervista avviene per
iscritto: scrivi le domande in un file, l'utente risponde dalla pagina Impostazioni e vieni
avviato di nuovo con le risposte.

## Dove sono i file

Esegui `uv run jobhunt-jobs where`: stampa in JSON la cartella dei dati (`home`). `HOME/...` è un
percorso lì dentro. I comandi `uv run ...` si lanciano dalla cartella del progetto.

Da leggere:
- `HOME/onboarding/cv.txt`: il testo del CV caricato (se c'è anche un PDF in `HOME/cv/originali/`
  e sai leggerlo, puoi guardarlo per l'impaginazione, ma i fatti si prendono dal testo).
- `HOME/onboarding/answers.md`: le risposte già date all'intervista (può mancare al primo giro).
- `HOME/cv/master/master_profile.yaml`: il profilo, se esiste già (lo completi, non lo riscrivi,
  salvo il caso del CV aggiornato qui sotto).
- `HOME/onboarding/cv_aggiornato.json`, se esiste: l'utente ha caricato un CV nuovo al posto di
  quello da cui era nato il profilo. Segui la sezione "CV aggiornato".
- `cv/example/master_profile.yaml` e `cv/example/profiles/example.yaml` (nel progetto): il
  formato esatto da seguire, con i commenti.
- `HOME/settings.json`, se esiste: le preferenze attuali.

## Regole che non si discutono

1. **Mai inventare.** Ogni fatto, data, numero e skill viene dal CV o dalle risposte. Se un dato
   manca, scrivi `TODO: <cosa manca>` (i valori TODO non finiscono mai nel CV) e fai una domanda.
2. **Numeri riservati.** Se l'utente dice che un numero è riservato o non approvato dall'azienda,
   mettilo con `confidential: true`.
3. Profilo e CV base nella lingua di `cv_language` che proponi (vedi sotto): in italiano se è `it`,
   altrimenti in inglese. Domande e messaggi all'utente in italiano, con il "tu".
4. Scrivi solo dentro `HOME`. Non toccare il codice del progetto.

## CV aggiornato

Se esiste `HOME/onboarding/cv_aggiornato.json` (`{"date": "...", "file": "..."}`), il CV in
`cv.txt` è più recente di quello da cui è nato il profilo. Di solito l'utente aveva caricato per
sbaglio una versione vecchia. Prima di seguire la procedura, aggiorna il profilo così:

- **Il CV nuovo vince.** Se il profilo e il CV nuovo non dicono la stessa cosa su date, titoli,
  ruoli, aziende, stato della laurea (per esempio "in corso" diventato "conseguita"), voti,
  competenze o lingue, correggi il profilo con il dato del CV nuovo.
- **Le cose nuove si aggiungono**: esperienze, progetti, risultati e skill che prima non c'erano.
- **Le risposte restano.** Ciò che viene da `answers.md` (numeri, dettagli STAR, cittadinanza,
  disponibilità) è vero anche se nel CV non compare: non toglierlo. Se una risposta contraddice il
  CV nuovo, tieni il dato più recente (le risposte hanno la data nel commento
  `<!-- risposte del ... -->`, il CV quella del file); nel dubbio tieni il CV nuovo e chiedi.
- **Non cancellare ciò che dal CV nuovo è sparito**: spesso si toglie solo per stare in una
  pagina. Tienilo nel profilo, togli quell'item dal CV base se non serve più e segnalalo nel
  messaggio finale.
- Rifai `summary_fragments` e il CV base (`base.yaml`) sul profilo aggiornato.
- Nel messaggio finale elenca in breve cosa hai corretto, cosa hai aggiunto e cosa è sparito dal
  CV nuovo ma resta nel profilo.

Non cancellare né modificare `cv_aggiornato.json`: lo toglie la dashboard quando hai finito.

## Procedura

### 1. Master profile → `HOME/cv/master/master_profile.yaml`
Segui il formato dell'esempio: `personal`, `summary_fragments.availability`, `application_facts`,
`experience` / `education` / `projects` con `items`, `skills`, `languages`.
- Un **item** per ogni risultato o attività concreta, con `id` brevi e unici (`acme_pipeline`).
- `star`: situation, task, action, result. Riempi solo ciò che è scritto; il resto `TODO: ...`.
- `cv_bullets.safe`: una riga forte, verbo d'azione in testa, solo fatti noti. `tech` se c'è
  abbastanza dettaglio tecnico.
- `metrics`: solo numeri presenti nel CV o nelle risposte.
- `application_facts`: cittadinanza, autorizzazione al lavoro, laurea, inizio, durata,
  trasferimento, preavviso, aspettativa di stipendio. Quello che non sai è `TODO`.

### 2. CV base → `HOME/cv/master/profiles/base.yaml`
Una selezione come `cv/example/profiles/example.yaml`, con le esperienze migliori per i ruoli
che l'utente cerca. Controlla e compila:
- `uv run jobhunt-cv check HOME/cv/master/profiles/base.yaml` (correggi finché è OK);
- `uv run jobhunt-cv build HOME/cv/master/profiles/base.yaml --out HOME/output/base`
  (exit 3 = più di una pagina: togli o accorcia).

### 3. Preferenze proposte → `HOME/onboarding/proposta_preferenze.json`
jobhunt serve a chiunque, non solo a chi lavora nel tech: un'infermiera, un cuoco, un'avvocata. Le
preferenze decidono quali offerte l'utente vede, quindi devono descrivere **il suo** lavoro, nella
**sua** zona e nelle **sue** lingue. Scrivi un JSON con i campi che sai dedurre (la dashboard li
applica se l'utente non ha ancora salvato le sue Impostazioni). Esempio per un'infermiera di Ragusa:
```json
{
  "custom_roles": [
    {"id": "r1", "label": "Infermiera di reparto",
     "words": ["infermiere", "infermiera", "infermieri", "infermiere/a", "nurse"],
     "exclude": ["oss", "operatore socio sanitario", "coordinatore", "coordinatrice"]},
    {"id": "r2", "label": "Infermiera domiciliare", "words": ["infermiere domiciliare", "infermiera domiciliare", "adi"]}
  ],
  "roles": ["r1", "r2"],
  "levels": ["graduate", "experienced"],
  "experience_years": 2,
  "contracts": [],
  "hours": [],
  "nights_ok": true,
  "places": [{"name": "Ragusa", "words": ["modica", "vittoria", "comiso", "scicli", "pozzallo", "ispica",
              "santa croce camerina", "chiaramonte gulfi", "acate", "monterosso almo", "giarratana"],
              "radius_km": 30, "country": "IT"}],
  "remote_ok": false,
  "languages": ["it"],
  "cv_language": "it",
  "countries": {"first": [], "favorites": [], "home": "IT"},
  "skills": ["triage", "gestione della terapia", "medicazioni", "blsd", "prelievi"],
  "sectors": {"love": ["health"], "like": ["public"]},
  "search": {"terms": ["infermiere", "infermiera", "infermiere domiciliare"]}
}
```

**Ruoli.** `roles` è l'elenco in ordine di priorità; ogni voce è un ruolo pronto oppure l'`id` di un
ruolo in `custom_roles`.
- I ruoli pronti coprono ingegneria, informatica e business. Usali solo se il CV è davvero di quel tipo,
  e scegli il ramo giusto: non proporre ruoli AI o dati a chi non li cerca.
  - Ingegneria: `mechanical` (meccanica, veicoli), `aerospace`, `biomedical` (dispositivi medici),
    `electronics` (elettronica, elettrica, embedded), `automation` (automazione, robotica, meccatronica),
    `chemical` (chimica, processo, materiali), `civil` (civile, edile, ambientale), `energy` (energia,
    impianti), `industrial` (gestionale, produzione, qualità), `engineering` (qualsiasi ramo: solo per chi
    non ha un ramo preferito, perché mostra tutto).
  - Informatica e dati: `swe`, `it_security` (sistemi, reti, cybersecurity), `data`, `ai_eng`, `ai_product`.
  - Business: `consulting`, `product`, `operations`, `finance`.
  - Di solito 2–4 ruoli: il ramo della laurea per primo, poi quelli vicini (un meccanico: `mechanical`,
    `automation`, `industrial`). I titoli senza ramo ("Graduate Engineer") compaiono comunque.
- Per tutto il resto scrivi `custom_roles` (2–5 ruoli, i più vicini al CV per primi):
  - `id`: `r1`, `r2`… unici;
  - `label`: il nome del ruolo, nella lingua dell'utente;
  - `words`: le parole che compaiono **nel titolo** degli annunci di quel lavoro, in minuscolo, nelle
    lingue dei posti dove cerca. Metti tutte le varianti: maschile e femminile, singolare e plurale,
    con la barra ("infermiere/a"), le sigle usate davvero. Un titolo con una di queste parole è un
    candidato;
  - `exclude`: le parole che nel titolo indicano un altro lavoro simile (per un'infermiera: OSS,
    coordinatore; per uno chef: lavapiatti).

**Livello ed esperienza.** `levels` tra `internship` (tirocinio), `graduate` (primo lavoro,
neolaureati, junior) ed `experienced` (con esperienza). Chi ha già lavorato nel suo campo ha
`experienced`, più `experience_years` (anni di lavoro nel campo, contati dal CV). Metti `internship`
solo se cerca un tirocinio: solo allora contano `start_year`, `duration_months` ed `enrolled`
(`enrolled` è true solo se sarà ancora iscritto all'università durante il tirocinio). Questi valori
pesano molto: un annuncio "solo per iscritti", o per chi si laurea dopo `start_year`, resta basso per
chi non lo è. Se il CV non dice la data di laurea, chiedila nelle domande.

**Contratto e orario.** `contracts` tra `permanent`, `fixed_term`, `freelance`, `apprenticeship`;
`hours` tra `full_time`, `part_time`; `nights_ok` se i turni di notte vanno bene. Se il CV non lo
dice lascia `[]` (va bene tutto) e `true`, e chiedilo nelle domande.

**Dove.** Sono limiti veri: un'offerta fuori zona non compare.
- Se l'utente vuole lavorare in città o zone precise, usa `places`: `name` è la città o il
  capoluogo, `words` sono i comuni vicini che contano come la stessa zona (scrivi solo comuni che
  esistono davvero e sono entro il raggio; nel dubbio lasciali fuori), `radius_km` il raggio,
  `country` il codice ISO del paese. Al primo giro di solito non lo sai: lascia `places` vuoto e
  chiedilo nelle domande ("In quali città o zone vuoi lavorare? Quanto sei disposta a spostarti?").
  Quando le risposte lo dicono, scrivi `places`.
- Se vuole muoversi tra paesi interi, lascia `places` vuoto e usa `countries`: `first` tutti i paesi
  in cui cercare, `favorites` (facoltativo, al massimo 5, scelti tra quelli di `first`) i preferiti,
  `home` il suo paese. Le offerte in paesi non elencati (né `first`, né `home`) non compaiono. Il
  visto non si indica: l'app lo deduce da `home` (chi ha casa nell'UE lavora senza visto in UE, SEE e
  Svizzera) e tiene basse le offerte dove serve, a meno che l'azienda non dica di offrirlo.

**Lingue.** `languages`: codici ISO 639-1 delle lingue in cui sa **lavorare** (almeno B2). Un
annuncio scritto in un'altra lingua, inglese compreso, non compare: non mettere `en` se l'inglese
non è da lavoro. Non compaiono nemmeno gli annunci che chiedono come obbligatoria una lingua che
non ha ("fluent in Japanese and English").

**Lingua del CV.** `cv_language`: la lingua in cui `/tailor` scrive CV, lettera e risposte.
- `it`: cerca solo in Italia, o non lavora in inglese (l'infermiera di Ragusa);
- `en`: cerca solo all'estero;
- `auto` (italiano per un annuncio in italiano, inglese per gli altri): cerca sia in Italia sia
  all'estero e lavora in inglese.
Nel dubbio `auto`. Il master resta uno: un CV nell'altra lingua riformula gli stessi fatti.

**Il resto.**
- `skills`: 10–25 parole chiave in minuscolo, come comparirebbero in un annuncio del suo campo,
  nella lingua degli annunci.
- `sectors`: scrivilo sempre (anche `{"love": [], "like": []}` se non lo sai); chiavi tra sports,
  music, film, gaming, ai, tech, finance, consulting, mobility, aerospace, energy, health, consumer,
  industry, public.
- `search.terms`: 4–10 ricerche brevi per LinkedIn e Indeed, scritte come le scriverebbe una persona
  **nella lingua del posto** in cui cerca (in Italia: "infermiere", non "nurse"). Senza livello o
  città: quelli li aggiunge l'app, che cerca nei `places` o in tutti i paesi scelti.

### 4. Domande → `HOME/onboarding/questions.json`
Un array di al massimo 8 domande, le più utili per prime:
```json
[{"id": "acme_result", "question": "In Acme hai detto di aver automatizzato il report: quanto tempo si risparmiava?", "hint": "Anche una stima va bene, se è onesta."}]
```
Chiedi ciò che rende il CV più forte o che serve per candidarsi: risultati e numeri delle
esperienze, date mancanti, livello delle lingue, data di laurea, quando può iniziare, settori che
ama, cittadinanza e permessi. Se non lo sai già, chiedi sempre **dove** vuole lavorare (città o
zone, quanto è disposta a spostarsi, se va bene anche all'estero), **che lavoro** cerca (conferma
dei ruoli che hai proposto) e **che contratto e orario** (indeterminato, part-time, turni di notte). Non ripetere domande già risposte in
`answers.md`. Se il profilo è completo, scrivi `[]`.

### 5. Messaggio finale (italiano, breve)
Cosa hai capito del profilo in due righe, quanti TODO restano e quante domande hai fatto (con un
CV aggiornato, anche cosa è cambiato: vedi sopra).
