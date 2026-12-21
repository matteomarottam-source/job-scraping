# La porta del sito (Cloudflare Worker)

Il Worker riceve **ogni** richiesta prima dei file statici (`run_worker_first` in `wrangler.jsonc`).
Senza una sessione valida si aprono solo la pagina di login e i suoi due file; tutto il resto (app,
offerte in `data/`, account, admin) risponde 401 oppure rimanda al login.

Il piano e le ragioni sono in `docs/jobhunt-web.md`, sezione "Sicurezza del login".

## Dove guardare

| File | Cosa fa |
|---|---|
| `src/app.ts` | L'ordine dei controlli: intestazioni, CSRF, sessione, indirizzi pubblici, porta, resto |
| `src/google.ts` | Verifica del token Google con `jose`: firma, emittente, destinatario, scadenza, nonce, email verificata |
| `src/db.ts` | Tutte le query: utenti, sessioni (solo l'hash), registro di sicurezza |
| `src/headers.ts` | CSP e le altre intestazioni di sicurezza, cache |
| `src/login-page.ts` | La pagina di login, il suo script e il suo stile |
| `migrations/` | Le tabelle di D1 |
| `test/login.test.ts` | I test di sicurezza: ogni attacco della lista deve essere respinto |

## Comandi

```bash
npm install          # la prima volta
npm test             # i test, dentro il runtime vero dei Worker, con un "Google finto"
npm run typecheck
npm run db:local     # crea le tabelle nel database locale (.wrangler/, non nel repo)
npm run dev          # il sito su http://localhost:8788 (prima: npm --prefix ../web run build:web)
```

Per `npm run dev` servono:
- `.dev.vars` (mai nel repo): copia `.dev.vars.example` e metti la tua email Google in `ADMIN_EMAIL`;
- le offerte in `../web/dist-web/data/` (un export di `jobhunt-jobs web-export`);
- l'ID client Google in `GOOGLE_CLIENT_ID` (`wrangler.jsonc`), altrimenti la pagina dice che manca.

## Se qualcosa non va

- **Un file si apre senza login**: controlla che `run_worker_first` sia `true` in `wrangler.jsonc`.
- **Il login fallisce**: la tabella `security_log` dice perché (`signature`, `audience`, `issuer`, `expired`,
  `nonce`, `email_not_verified`, `not_listed`, `blocked`, `rate_limited`...).
  In locale: `npx wrangler d1 execute DB --local --command "SELECT * FROM security_log ORDER BY id DESC LIMIT 10"`.
- **Il primo accesso non ti rende admin**: l'email in `ADMIN_EMAIL` deve essere quella dell'account Google, e
  nel database non deve esserci già un admin.
- **La console del browser segnala la CSP**: la regola è in `src/headers.ts`. Allargala solo per quello che serve.
