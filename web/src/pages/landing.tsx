import { useRef, type MouseEvent } from 'react'
import { useNavigate } from 'react-router'
import shotUrl from '@/assets/landing-app.webp'
import { SECTORS, SECTOR_LABEL } from '@/lib/format'
import './landing.css'

// Landing: lo screenshot di "Oggi", un po' storto; cliccandolo lo schermo vola a tutta pagina e si entra nell'app (/oggi).
// Il disegno viene dal prototipo A in docs/prototipi-landing/index.html.

function Plus({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" aria-hidden>
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

/** "jobhunt" dentro il testo: sempre col marchio, mai come parola semplice. */
export function Wordmark() {
  return (
    <span className="wordmark">
      <i><Plus /></i>jobhunt
    </span>
  )
}

// Testi della landing: tutto viene dal README, niente promesse che l'app non mantiene.
const STEPS: [string, string][] = [
  ['Raccoglie', 'Scarica le offerte dai siti lavoro di circa 135 aziende, più LinkedIn e Indeed, senza login e con calma: una richiesta al secondo.'],
  ['Valuta', 'Dà un punteggio a ogni offerta con regole chiare: ruolo, paese, lingue, competenze, date di inizio. Ogni punto ha la sua ragione scritta.'],
  ['Prepara', 'Per le offerte che scegli scrive CV di una pagina, lettera, risposte ai moduli, messaggi per i recruiter e un report di compatibilità. In 3-5 minuti.'],
  ['Tu invii', 'Rileggi, copi le risposte nel modulo dell\'azienda e segni l\'invio. Non manda niente da solo.'],
]

const PROMISES: [string, string][] = [
  ['Niente inventato', 'Ogni riga del CV viene dal profilo che scrivi tu. Numeri inventati, competenze che non hai e dati riservati vengono scartati.'],
  ['I dati restano tuoi', 'Offerte, profilo e candidature stanno in una cartella sul tuo computer. L\'app risponde solo da lì e non finiscono nel codice.'],
  ['Nessuna chiave da pagare', 'Scrive con l\'abbonamento che hai già, tramite Claude Code. Codex e Gemini funzionano in via sperimentale.'],
  ['Un comando e parti', 'Si installa con un comando su Mac o Windows. Carichi il CV, rispondi a qualche domanda e il profilo è pronto.'],
]

const EASE = {
  press: 'cubic-bezier(.3,0,.5,1)',
  fly: 'cubic-bezier(.75,0,.15,1)',
  settle: 'cubic-bezier(.3,1.6,.6,1)',
  out: 'cubic-bezier(.55,0,.8,.2)',
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Somma delle rotazioni applicate all'elemento e ai suoi genitori, in gradi. */
function angleOf(el: Element) {
  let a = 0
  for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
    const m = getComputedStyle(n).transform
    if (m && m.startsWith('matrix(')) {
      const [x, y] = m.slice(7, -1).split(',').map(Number)
      a += (Math.atan2(y, x) * 180) / Math.PI
    }
  }
  return a
}

export function LandingPage() {
  const navigate = useNavigate()
  const root = useRef<HTMLDivElement>(null)
  const shot = useRef<HTMLButtonElement>(null)
  const busy = useRef(false)

  const enter = async () => {
    const page = root.current, button = shot.current
    if (busy.current || !page || !button) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return navigate('/oggi')
    busy.current = true
    const frame = button.querySelector<HTMLElement>('.l-frame')!
    const sticker = button.querySelector<HTMLElement>('.l-sticker')!
    const run = (el: Element, kf: Keyframe[], opt: KeyframeAnimationOptions) => el.animate(kf, { fill: 'both', ...opt })

    // 1. Il bollino salta via e il testo scivola giù, a cascata
    run(sticker, [{ scale: 1, rotate: '0deg' }, { scale: 1.25, rotate: '-15deg', offset: 0.35 }, { scale: 0, rotate: '200deg' }],
      { duration: 260, easing: EASE.press })
    page.querySelectorAll('.l-nav, .l-hero-text > *').forEach((el, i) =>
      run(el, [{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '0 28px' }], { duration: 320, delay: i * 35, easing: EASE.out }))
    await wait(230)

    // 2. Un clone dello schermo, impaginato a tutta larghezza, parte esattamente da sopra l'originale
    //    (posizione, rotazione, scala) e torna a "nessun transform". Bordo, angoli, ombra e barra del browser
    //    sono compensati per la scala, così il passaggio non si vede.
    const W = innerWidth, w0 = frame.offsetWidth, h0 = frame.offsetHeight
    const r = frame.getBoundingClientRect(), a = angleOf(frame), rad = (a * Math.PI) / 180
    const s = w0 / W, cx = r.left + r.width / 2, cy = r.top + r.height / 2
    const tx = cx + (-w0 / 2) * Math.cos(rad) - (-h0 / 2) * Math.sin(rad)
    const ty = cy + (-w0 / 2) * Math.sin(rad) + (-h0 / 2) * Math.cos(rad)
    const barH = frame.querySelector<HTMLElement>('.l-bar')!.offsetHeight

    const fly = document.createElement('div')
    fly.className = 'l-flyer'
    fly.style.width = W + 'px'
    const f = frame.cloneNode(true) as HTMLElement
    fly.appendChild(f)
    const bar = f.querySelector<HTMLElement>('.l-bar')!
    bar.style.width = w0 - 4 + 'px'
    const curtain = document.createElement('div')
    curtain.className = 'l-curtain'
    document.body.append(curtain, fly)
    frame.style.visibility = 'hidden'

    const T = (x: number, y: number, deg: number, sc: number) => `translate(${x}px, ${y}px) rotate(${deg}deg) scale(${sc})`
    const D = 860
    // la "pressione": l'ombra si schiaccia come nei pulsanti dell'app, poi lo schermo vola e si assesta
    const flight = run(fly, [
      { transform: T(tx, ty, a, s), easing: EASE.press },
      { transform: T(tx - 5, ty + 5, a, s * 0.985), offset: 0.14, easing: EASE.fly },
      { transform: T(0, 0, 2.2, 1), offset: 0.82, easing: EASE.settle },
      { transform: T(0, 0, 0, 1) },
    ], { duration: D })
    run(f, [
      { borderWidth: 2 / s + 'px', borderRadius: 16 / s + 'px', boxShadow: `${-12 / s}px ${12 / s}px 0 0 var(--ink)`, paddingTop: barH / s + 'px' },
      { boxShadow: '0 0 0 0 var(--ink)', offset: 0.14 },
      { borderWidth: 2 / s + 'px', borderRadius: 16 / s + 'px', paddingTop: barH / s + 'px', offset: 0.3 },
      { borderWidth: '0px', borderRadius: '0px', boxShadow: '0 0 0 0 var(--ink)', paddingTop: '0px', offset: 0.82 },
      { borderWidth: '0px', borderRadius: '0px', boxShadow: '0 0 0 0 var(--ink)', paddingTop: '0px' },
    ], { duration: D, easing: 'cubic-bezier(.6,0,.3,1)' })
    run(bar, [
      { transform: `scale(${1 / s})`, opacity: 1 },
      { transform: `scale(${1 / s})`, opacity: 1, offset: 0.3 },
      { transform: `scale(${1 / s}) translateY(-100%)`, opacity: 0, offset: 0.65 },
      { transform: `scale(${1 / s}) translateY(-100%)`, opacity: 0 },
    ], { duration: D, easing: EASE.fly })
    run(curtain, [{ opacity: 0 }, { opacity: 0, offset: 0.3 }, { opacity: 1, offset: 0.7 }, { opacity: 1 }], { duration: D })
    await flight.finished

    // 3. Sotto lo schermo arriva l'app vera; il clone e la tenda si dissolvono
    window.scrollTo({ top: 0, behavior: 'instant' })
    navigate('/oggi')
    await wait(60)
    await Promise.all([fly, curtain].map((el) => el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: 'forwards' }).finished))
    fly.remove()
    curtain.remove()
  }

  const toSection = (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault()
    document.querySelector(e.currentTarget.hash)?.scrollIntoView({ behavior: 'smooth' })
  }

  return (
    <div className="landing" ref={root}>
      <nav className="l-nav">
        <a className="l-logo" href="/" aria-label="jobhunt"
          onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>
          <i><Plus /></i>jobhunt
        </a>
        <div className="l-links">
          <a href="#come-funziona" onClick={toSection}>Come funziona</a>
          <a href="#per-chi-e" onClick={toSection}>Per chi è</a>
          <button type="button" className="l-btn" onClick={enter}>Entra</button>
        </div>
      </nav>

      <header className="l-hero">
        <div className="l-hero-text">
          <span className="l-kicker">Tirocini e primo lavoro</span>
          <h1>Meno annunci,<br />più <em>candidature</em> fatte bene.</h1>
          <p className="l-lead">
            <Wordmark /> raccoglie le offerte, ti dice quali valgono il tuo tempo e prepara CV, lettera e risposte su misura.
            Tu rileggi e invii.
          </p>
          <div className="l-ctas">
            <button type="button" className="l-btn" onClick={enter}>Entra in <Wordmark /> →</button>
            <a className="l-btn ghost" href="#come-funziona" onClick={toSection}>Come funziona</a>
          </div>
        </div>
        <button type="button" className="l-shot" ref={shot} onClick={enter} aria-label="Entra in jobhunt">
          <div className="l-frame">
            <div className="l-bar" aria-hidden><b /><b /><b /><span>jobhunt.localhost:8765/oggi</span></div>
            <img src={shotUrl} alt="" width={2000} height={1127} />
          </div>
          <span className="l-sticker" aria-hidden>Clicca<br />per<br />entrare</span>
        </button>
      </header>

      <section className="l-more" id="come-funziona">
        <span className="l-kicker">Come funziona</span>
        <h2>Quattro passi, l'ultimo è tuo.</h2>
        <ol className="l-steps">
          {STEPS.map(([title, text], i) => (
            <li key={title} className="l-card">
              <span className="l-num">{i + 1}</span>
              <h3>{title}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="l-more" id="per-chi-e">
        <span className="l-kicker">Per chi è</span>
        <h2>Per chi cerca un tirocinio o un primo lavoro in Europa.</h2>
        <p className="l-text">
          Ingegneria meccanica, aerospaziale, biomedica o gestionale, informatica, dati, consulenza, finanza: in
          Impostazioni scegli tu ruoli, paesi, lingue e settori. Ogni offerta finisce in un settore, e quelli che ami
          prendono un punto in più.
        </p>
        <ul className="l-chips">
          {SECTORS.filter((s) => s !== 'other').map((s) => <li key={s}>{SECTOR_LABEL[s]}</li>)}
        </ul>
      </section>

      <section className="l-more" id="perche-fidarsi">
        <span className="l-kicker">Perché fidarsi</span>
        <h2>Onesto con le aziende, tuo nei dati.</h2>
        <div className="l-grid">
          {PROMISES.map(([title, text]) => (
            <div key={title} className="l-card">
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="l-final">
        <h2>Le offerte ci sono già. Scegli le tue.</h2>
        <button type="button" className="l-btn" onClick={enter}>Entra in <Wordmark /> →</button>
      </section>
    </div>
  )
}
