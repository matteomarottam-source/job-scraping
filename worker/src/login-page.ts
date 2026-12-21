// The only page anyone can open without a session. No inline scripts or styles (the CSP forbids
// them): the script and the style are two small files served next to it, also public.

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** Where to go after the login: only a plain path of this site, never another site. */
export function safeNext(value: string | undefined): string {
  return value && value.length <= 200 && /^\/(?!\/)[A-Za-z0-9\-_/]*$/.test(value) ? value : '/'
}

const PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'

export function loginPage(opts: { clientId: string; nonce: string; next: string }): string {
  const ready = opts.clientId !== ''
  return `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light">
<meta name="robots" content="noindex">
<title>Accedi · jobhunt</title>
<link rel="stylesheet" href="/auth/login.css">
<script src="/auth/login.js"></script>
${ready ? '<script src="https://accounts.google.com/gsi/client" async></script>' : ''}
</head>
<body>
<main class="card" id="login" data-client-id="${esc(opts.clientId)}" data-nonce="${esc(opts.nonce)}" data-next="${esc(opts.next)}">
  <p class="mark"><i>${PLUS}</i>jobhunt</p>
  <h1>Entra</h1>
  <p class="lead">Per ora si entra solo su invito. Accedi con l'account Google che è stato invitato.</p>
  ${ready ? '<div id="google-button" class="button-slot"></div>' : '<p class="notice">Il login non è ancora configurato: manca l\'ID client Google.</p>'}
  <p id="error" class="error" role="alert" hidden></p>
  <p class="fine">Google ci dice solo chi sei (nome ed email). Niente password, e i tuoi dati di ricerca restano nel tuo browser.</p>
</main>
</body>
</html>`
}

export const LOGIN_JS = `// Login page: shows Google's button and sends its signed token to the Worker.
(function () {
  var libReady = false, domReady = false
  function box() { return document.getElementById('login') }
  function fail(text) {
    var el = document.getElementById('error')
    el.textContent = text
    el.hidden = false
  }
  async function onCredential(response) {
    try {
      var res = await fetch('/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: response.credential }),
      })
      if (res.ok) return location.replace(box().dataset.next || '/')
      var body = await res.json().catch(function () { return {} })
      fail((body.error || 'Accesso non riuscito.') + ' Ricarica la pagina per riprovare.')
    } catch (e) {
      fail('Connessione non riuscita. Ricarica la pagina per riprovare.')
    }
  }
  // Google's library and the page can finish loading in either order: start when both are there.
  function start() {
    if (!libReady || !domReady) return
    google.accounts.id.initialize({
      client_id: box().dataset.clientId,
      nonce: box().dataset.nonce,
      callback: onCredential,
      ux_mode: 'popup',
      auto_select: false,
      context: 'signin',
    })
    google.accounts.id.renderButton(document.getElementById('google-button'), {
      type: 'standard', theme: 'outline', size: 'large', text: 'continue_with', shape: 'rectangular',
      logo_alignment: 'left', locale: 'it', width: 280,
    })
  }
  window.onGoogleLibraryLoad = function () { libReady = true; start() }
  document.addEventListener('DOMContentLoaded', function () { domReady = true; start() })
})()
`

export const LOGIN_CSS = `*{box-sizing:border-box}
html,body{margin:0;min-height:100%}
body{display:grid;place-items:center;min-height:100vh;padding:24px;background:#fff6ea;color:#14213d;
  font:16px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.card{width:100%;max-width:400px;padding:32px 28px;background:#fff;border:1.5px solid #14213d;border-radius:16px;
  box-shadow:-5px 5px 0 0 #14213d}
.mark{display:flex;align-items:center;gap:.4em;margin:0 0 28px;font-weight:800;font-size:22px;letter-spacing:-.03em;line-height:1}
.mark i{position:relative;display:inline-block;width:.842em;height:.842em;border-radius:.23em;background:#ff6b2c}
.mark svg{position:absolute;inset:0;margin:auto;width:.579em;height:.579em;fill:none;stroke:#14213d;stroke-width:3.5;stroke-linecap:round}
h1{margin:0 0 8px;font-size:28px;line-height:1.2;letter-spacing:-.02em}
.lead{margin:0 0 24px;color:#3d4660}
.button-slot{min-height:44px}
.notice,.error{margin:16px 0 0;padding:12px 14px;border:1.5px solid #14213d;border-radius:10px;font-size:15px}
.notice{background:#fff6ea}
.error{background:#ffe3d6}
.fine{margin:24px 0 0;font-size:13px;color:#5b6378}
`
