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
3. Profilo e CV in inglese; domande e messaggi all'utente in italiano, con il "tu".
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
Un JSON con solo i campi che sai dedurre (la dashboard li applica se l'utente non ha ancora
salvato le sue Impostazioni):
```json
{
  "roles": ["consulting", "engineering"],
  "levels": ["internship", "graduate"],
  "languages": ["en", "it"],
  "skills": ["python", "matlab", "excel"],
  "start_year": 2027,
  "duration_months": 6,
  "enrolled": false,
  "countries": {"first": ["DE", "NL", "CH"], "also": ["GB"], "home": "IT"},
  "sectors": {"love": ["sports"], "like": []},
  "search": {"terms": ["strategy consulting intern", "mechanical engineering intern"], "countries": ["DE", "NL"]}
}
```
- `roles`, in ordine di priorità, tra: `ai_eng`, `ai_product`, `data`, `product`, `swe`,
  `consulting`, `engineering`, `operations`, `finance`.
- `languages`: codici ISO 639-1 delle lingue che parla ad almeno livello B2.
- `skills`: 10–25 parole chiave in minuscolo, come comparirebbero in un annuncio.
- `enrolled`: true solo se sarà ancora iscritto all'università durante il tirocinio.
- `sectors`: scrivilo sempre (anche `{"love": [], "like": []}` se non lo sai); chiavi tra sports, music, film, gaming, ai, tech, finance, consulting, mobility,
  aerospace, energy, health, consumer, industry, public.
- `search.terms`: 6–10 ricerche in inglese per LinkedIn/Indeed, brevi (3–4 parole).
- `countries`: codici ISO a due lettere.

### 4. Domande → `HOME/onboarding/questions.json`
Un array di al massimo 8 domande, le più utili per prime:
```json
[{"id": "acme_result", "question": "In Acme hai detto di aver automatizzato il report: quanto tempo si risparmiava?", "hint": "Anche una stima va bene, se è onesta."}]
```
Chiedi ciò che rende il CV più forte o che serve per candidarsi: risultati e numeri delle
esperienze, date mancanti, livello delle lingue, data di laurea, quando può iniziare, paesi e
ruoli che cerca, settori che ama, cittadinanza e permessi. Non ripetere domande già risposte in
`answers.md`. Se il profilo è completo, scrivi `[]`.

### 5. Messaggio finale (italiano, breve)
Cosa hai capito del profilo in due righe, quanti TODO restano e quante domande hai fatto (con un
CV aggiornato, anche cosa è cambiato: vedi sopra).
