// jobhunt dashboard — vanilla JS, no build step.
// Everything that comes from job sites is escaped with esc(); markdown arrives pre-rendered
// by the server with raw HTML disabled.

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const STATUS = {
  new: "Da vedere", shortlisted: "Preferita", prepared: "Pacchetto pronto", applied: "Inviata",
  interview: "Colloquio", offer: "Offerta", rejected: "Rifiutata", ignored: "Scartata",
};
const TRACK = { ai_eng: "AI / LLM Eng", ai_product: "AI Product", data: "Data / ML", product: "Product", swe: "Software", other: "Altro" };
const LEVEL = { internship: "Tirocinio", graduate: "Graduate / Junior", unknown: "" };
// Lucide icons (ISC licence), inline so the app works offline.
const SVG = (paths, sw = 2) => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const ICON = {
  external: SVG('<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>'),
  back: SVG('<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>'),
  folder: SVG('<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>'),
  spark: SVG('<path d="M9.94 14.06 2 22"/><path d="m18 2 4 4-12 12-4-4Z"/><path d="M14 6l4 4"/>'),
  check: SVG('<path d="M20 6 9 17l-5-5"/>', 2.5),
  copy: SVG('<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>'),
};
const TIER = { A: "Europa", B: "Regno Unito", C: "Extra UE", IT: "Italia", "?": "Zona ?" };

const state = {
  meta: null, items: [], total: 0, selected: null, detail: null, subtab: "annuncio",
  offset: 0, pollers: {}, filters: loadFilters(),
};

// ------------------------------------------------------------------ api
async function api(path, opts = {}) {
  const init = { ...opts, headers: { "X-Jobhunt": "1", ...(opts.body ? { "Content-Type": "application/json" } : {}) } };
  if (opts.body && typeof opts.body !== "string") init.body = JSON.stringify(opts.body);
  const res = await fetch(path, init);
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  if (!res.ok) throw new Error(data?.detail || `Errore ${res.status}`);
  return data;
}

function toast(msg, ms = 2600) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), ms);
}

// ------------------------------------------------------------------ helpers
function flag(cc) {
  return cc && cc.length === 2 ? `<span class="cc" title="Paese">${esc(cc.toUpperCase())}</span>` : "";
}
function scoreClass(s) { return s >= 85 ? "s-top" : s >= 70 ? "s-good" : s >= 50 ? "s-mid" : "s-low"; }
function ago(iso) {
  if (!iso) return "";
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 864e5);
  if (isNaN(days)) return "";
  if (days <= 0) return "oggi";
  if (days === 1) return "ieri";
  if (days < 60) return `${days} giorni fa`;
  return `${Math.round(days / 30)} mesi fa`;
}
function flagTag(f) {
  const bad = /tedesco|francese|olandese|svedese|lingua|visto|non pagato|iscrizione|anni|PhD|assente/i.test(f);
  const good = /lo parli|2027|6 mesi/i.test(f);
  return `<span class="tag ${bad ? "warn" : good ? "good" : ""}">${esc(f)}</span>`;
}
function loadFilters() {
  try { return { q: "", status: "new", track: "", tier: "", level: "", sort: "score", min: 60, ...JSON.parse(localStorage.getItem("jh-filters") || "{}") }; }
  catch { return { q: "", status: "new", track: "", tier: "", level: "", sort: "score", min: 60 }; }
}
function saveFilters() { localStorage.setItem("jh-filters", JSON.stringify(state.filters)); }

// ------------------------------------------------------------------ header
async function refreshStats() {
  const s = await api("/api/stats");
  const [lo, hi] = s.weekly_target;
  const pct = Math.min(100, Math.round((s.applied_week / lo) * 100));
  $("#week").innerHTML = `<span>Inviate in 7 giorni</span><span class="bar"><i style="width:${pct}%"></i></span><b>${s.applied_week}</b><span>/ ${lo}–${hi}</span>`;
  const kpis = [
    ["Da vedere (70+)", s.new_top, { status: "new", min: 70 }],
    ["Preferite", s.by_status.shortlisted, { status: "shortlisted", min: 0 }],
    ["Pacchetti pronti", s.by_status.prepared, { status: "prepared", min: 0 }],
    ["Inviate", s.by_status.applied, { status: "applied", min: 0 }],
    ["Colloqui", s.by_status.interview + s.by_status.offer, { status: "interview", min: 0 }],
  ];
  const f = state.filters;
  $("#kpis").innerHTML = kpis.map(([label, n, flt], i) => `
    <button class="kpi" type="button" data-kpi="${i}" aria-pressed="${f.status === flt.status && (flt.status !== "new" || f.min >= 70)}">
      <b>${n}</b><span>${label}</span></button>`).join("");
  document.querySelectorAll("[data-kpi]").forEach((b) => (b.onclick = () => {
    Object.assign(state.filters, kpis[Number(b.dataset.kpi)][2]);
    syncFilterInputs();
    location.hash = "#/offerte";
    loadList();
    refreshStats();
  }));
  const last = s.last_run;
  $("#last-run").textContent = last
    ? `Ultima raccolta: ${new Date(last.started).toLocaleString("it-IT")} · ${last.new ?? 0} nuove su ${last.kept ?? 0} pertinenti`
    : "Nessuna raccolta ancora.";
  state.stats = s;
}

// ------------------------------------------------------------------ list
async function loadList(append = false) {
  const f = state.filters;
  state.offset = append ? state.offset + 100 : 0;
  const qs = new URLSearchParams({ q: f.q, status: f.status, track: f.track, tier: f.tier, level: f.level, sort: f.sort, min_score: f.min, limit: 100, offset: state.offset });
  const data = await api(`/api/jobs?${qs}`);
  state.items = append ? state.items.concat(data.items) : data.items;
  state.total = data.total;
  renderList();
}

function renderList() {
  const ul = $("#job-list");
  $("#list-count").textContent = `${state.total} offerte`;
  if (!state.items.length) {
    ul.innerHTML = `<li class="job" style="cursor:default"><span></span><span class="muted">Nessuna offerta con questi filtri.</span></li>`;
  } else {
    ul.innerHTML = state.items.map((j) => `
      <li class="job" role="option" data-id="${j.id}" aria-selected="${j.id === state.selected}">
        <span class="score ${scoreClass(j.score)}" title="Punteggio">${j.score}</span>
        <span>
          <span class="t">${esc(j.title)}</span>
          <span class="s">${esc(j.company)} · ${flag(j.countries[0])} ${esc(j.location || j.countries.join(", "))}</span>
        </span>
        <span class="side">
          <span class="tag ${j.track === "ai_eng" ? "accent" : ""}">${esc(TRACK[j.track] || j.track)}</span>
          <span class="icons">
            ${j.status !== "new" ? `<span class="tag">${esc(STATUS[j.status])}</span>` : ""}
            ${j.has_package ? `<span class="tag good" title="Pacchetto pronto">CV</span>` : ""}
            ${!j.has_description ? `<span class="tag warn" title="Descrizione assente">senza testo</span>` : ""}
          </span>
        </span>
      </li>`).join("");
  }
  $("#more").hidden = state.items.length >= state.total;
}

function selectJob(id, { scroll = true } = {}) {
  state.selected = id;
  $$("#job-list .job").forEach((li) => li.setAttribute("aria-selected", String(Number(li.dataset.id) === id)));
  if (scroll) $(`#job-list .job[data-id="${id}"]`)?.scrollIntoView({ block: "nearest" });
  if (location.hash !== `#/offerte/${id}`) history.replaceState(null, "", `#/offerte/${id}`);
  loadDetail(id);
}

// ------------------------------------------------------------------ detail
async function loadDetail(id) {
  try {
    state.detail = await api(`/api/jobs/${id}`);
  } catch (e) {
    $("#detail").innerHTML = `<div class="empty"><p>${esc(e.message)}</p></div>`;
    return;
  }
  if (!state.detail.package.files.cv && state.subtab !== "annuncio" && state.subtab !== "note") state.subtab = "annuncio";
  renderDetail();
  $(".split").classList.add("show-detail");
  if (state.detail.tailor_running) watchTailor(id);
}

function renderDetail() {
  const j = state.detail;
  const files = j.package.files;
  const hasPkg = Object.keys(files).length > 0;
  const tabs = [
    ["annuncio", "Annuncio", true],
    ["cv", "CV", !!files.cv],
    ["letter", "Lettera", !!files.letter],
    ["answers", "Risposte", !!files.answers],
    ["outreach", "Outreach", !!files.outreach],
    ["report", "Report", !!files.report],
    ["note", "Note", true],
  ];
  const posted = j.posted_at ? `Pubblicata ${ago(j.posted_at)}` : "";
  $("#detail").innerHTML = `
    <button class="btn ghost small mobile-back" type="button" id="back" style="margin-bottom:8px">${ICON.back} Lista</button>
    <div class="d-head">
      <h1>${esc(j.title)}</h1>
      <div class="d-sub">
        <b>${esc(j.company)}</b>
        <span>${flag(j.countries[0])} ${esc(j.locations.slice(0, 3).join(" · ") || "?")}</span>
        ${posted ? `<span>${posted}</span>` : ""}
        <span class="tag">${esc(j.source)}</span>
        ${j.active ? "" : `<span class="tag bad">Non più online</span>`}
      </div>
    </div>
    <div class="d-actions">
      ${j.url ? `<a class="btn" href="${esc(j.url)}" target="_blank" rel="noopener noreferrer">${ICON.external} Apri annuncio</a>` : ""}
      ${j.apply_url && j.apply_url !== j.url ? `<a class="btn" href="${esc(j.apply_url)}" target="_blank" rel="noopener noreferrer">${ICON.external} Candidati</a>` : ""}
      <button class="btn primary" type="button" id="btn-tailor" ${j.has_description && state.meta.claude ? "" : "disabled"}
        title="${!j.has_description ? "Prima incolla la descrizione" : !state.meta.claude ? "Claude Code non trovato" : "Usa il tuo abbonamento Claude"}">
        ${ICON.spark} ${j.tailor_running ? "Preparazione in corso…" : hasPkg ? "Rigenera pacchetto" : "Prepara pacchetto con Claude"}
      </button>
      ${j.package.dir ? `<button class="btn ghost" type="button" id="btn-folder">${ICON.folder} Apri cartella</button>` : ""}
    </div>
    <div class="status-bar" role="group" aria-label="Stato">
      ${state.meta.statuses.map((s) => `<button type="button" data-status="${s}" aria-pressed="${j.status === s}">${STATUS[s]}</button>`).join("")}
    </div>
    <div id="tailor-box"></div>
    <div class="subtabs" role="tablist">
      ${tabs.map(([k, label, on]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${state.subtab === k}" ${on ? "" : "disabled"}>${label}</button>`).join("")}
    </div>
    <div id="tab-body"></div>`;

  $("#back").onclick = () => $(".split").classList.remove("show-detail");
  $$(".status-bar button").forEach((b) => (b.onclick = () => setStatus(j.id, b.dataset.status)));
  $$(".subtabs button").forEach((b) => (b.onclick = () => { state.subtab = b.dataset.tab; renderDetail(); }));
  $("#btn-tailor").onclick = () => startTailor(j.id);
  $("#btn-folder")?.addEventListener("click", () => api(`/api/jobs/${j.id}/open-folder`, { method: "POST" }).catch((e) => toast(e.message)));
  renderTab();
  if (j.tailor_running) watchTailor(j.id);
}

async function renderTab() {
  const j = state.detail;
  const body = $("#tab-body");
  const tab = state.subtab;
  if (tab === "annuncio") {
    const reasons = j.reasons.map((r) => {
      const m = r.match(/^([+-]\d+)\s+(.*)$/);
      return m ? `<li><span class="pts ${m[1][0] === "+" ? "plus" : "minus"}">${m[1]}</span><span>${esc(m[2])}</span></li>` : `<li><span class="pts"></span>${esc(r)}</li>`;
    }).join("");
    body.innerHTML = `
      <div class="grid2">
        <div class="card">
          <h3>Punteggio ${j.score}</h3>
          <ul class="reasons">${reasons}</ul>
          ${j.rejected ? `<p class="notice">Scartata dai filtri: ${esc(j.rejected)}</p>` : ""}
        </div>
        <div class="card">
          <h3>Da sapere</h3>
          <div class="flags">${j.flags.length ? j.flags.map(flagTag).join("") : `<span class="muted">Niente da segnalare.</span>`}</div>
          <p class="small muted" style="margin:10px 0 0">${esc(LEVEL[j.level] || "")} · ${esc(TRACK[j.track] || "")} · ${esc(TIER[j.tier] || "")}${j.category ? " · " + esc(j.category) : ""}</p>
        </div>
      </div>
      ${j.description ? `<div class="desc">${esc(j.description)}</div>` : `
        <div class="notice">Questo annuncio è arrivato senza descrizione (succede con LinkedIn). Aprilo, copia il testo e incollalo qui: servirà a Claude per preparare il pacchetto e a ricalcolare il punteggio.</div>
        <textarea id="paste" rows="10" placeholder="Incolla qui il testo completo dell'annuncio…"></textarea>
        <div class="btn-row" style="margin-top:8px"><button class="btn primary" type="button" id="save-desc">Salva descrizione</button></div>`}`;
    $("#save-desc")?.addEventListener("click", async () => {
      try {
        state.detail = await api(`/api/jobs/${j.id}/description`, { method: "PUT", body: { text: $("#paste").value } });
        toast("Descrizione salvata, punteggio ricalcolato");
        renderDetail();
        loadList();
      } catch (e) { toast(e.message); }
    });
  } else if (tab === "cv" || tab === "letter") {
    body.innerHTML = `<div class="btn-row" style="margin-bottom:8px">
        <a class="btn small" href="/api/jobs/${j.id}/file/${tab}" target="_blank" rel="noopener">${ICON.external} Apri il PDF in una nuova scheda</a></div>
      <iframe class="pdf" title="${tab === "cv" ? "CV" : "Lettera"}" src="/api/jobs/${j.id}/file/${tab}#view=FitH&navpanes=0"></iframe>`;
  } else if (tab === "note") {
    body.innerHTML = `
      <textarea id="notes" rows="8" placeholder="Contatti, date, cosa ti hanno detto…">${esc(j.notes)}</textarea>
      <p class="small muted" id="notes-state">Si salva da solo.</p>
      <h3 style="margin-top:16px">Storico</h3>
      <ul class="timeline">${j.events.length ? j.events.map((e) => `<li>${new Date(e.at).toLocaleString("it-IT")} → ${esc(STATUS[e.status] || e.status)}</li>`).join("") : "<li>Nessun cambio di stato.</li>"}</ul>`;
    let t;
    $("#notes").addEventListener("input", (ev) => {
      clearTimeout(t);
      $("#notes-state").textContent = "…";
      t = setTimeout(async () => {
        await api(`/api/jobs/${j.id}`, { method: "PATCH", body: { notes: ev.target.value } });
        state.detail.notes = ev.target.value;
        $("#notes-state").textContent = "Salvato.";
      }, 600);
    });
  } else {
    body.innerHTML = `<p class="muted">Carico…</p>`;
    try {
      const doc = await api(`/api/jobs/${j.id}/package/${tab}`);
      if (tab === "report") {
        body.innerHTML = `<div class="md">${doc.html}</div>`;
      } else {
        body.innerHTML = `<p class="small muted">Copia ogni blocco nel modulo o nel messaggio. Quello tra parentesi quadre va completato da te.</p>` +
          doc.sections.map((s, i) => `
          <div class="card answer">
            <header><h4>${esc(s.title)}</h4><button class="btn small" type="button" data-copy="${i}">${ICON.copy} Copia</button></header>
            ${s.note ? `<p class="small muted" style="margin:0 0 6px">${esc(s.note)}</p>` : ""}
            <div class="body">${esc(s.text)}</div>
            <div class="meta">${s.text.length} caratteri · ${s.text.split(/\s+/).filter(Boolean).length} parole</div>
          </div>`).join("");
        $$("[data-copy]", body).forEach((b) => (b.onclick = async () => {
          await navigator.clipboard.writeText(doc.sections[Number(b.dataset.copy)].text);
          b.innerHTML = `${ICON.check} Copiato`;
          setTimeout(() => (b.innerHTML = `${ICON.copy} Copia`), 1500);
        }));
      }
    } catch (e) { body.innerHTML = `<p class="notice">${esc(e.message)}</p>`; }
  }
}

async function setStatus(id, status) {
  try {
    state.detail = await api(`/api/jobs/${id}`, { method: "PATCH", body: { status } });
    toast(`Spostata in “${STATUS[status]}”`);
    renderDetail();
    const item = state.items.find((x) => x.id === id);
    if (item) item.status = status;
    renderList();
    refreshStats();
  } catch (e) { toast(e.message); }
}

// ------------------------------------------------------------------ tasks
async function startTailor(id) {
  try {
    const t = await api(`/api/jobs/${id}/tailor`, { method: "POST" });
    toast("Claude sta preparando il pacchetto: ci vogliono alcuni minuti");
    state.detail.tailor_running = true;
    renderDetail();
    followTask(t.id, id);
  } catch (e) { toast(e.message, 4000); }
}

async function watchTailor(jobId) {
  const tasks = await api("/api/tasks");
  const t = tasks.find((x) => x.kind === "tailor" && x.job_id === jobId && x.status === "running");
  if (t) followTask(t.id, jobId);
}

function followTask(taskId, jobId = null) {
  if (state.pollers[taskId]) return;
  $("#task-dot").hidden = false;
  const tick = async () => {
    let t;
    try { t = await api(`/api/tasks/${taskId}`); } catch { return; }
    if (jobId !== null && state.detail?.id === jobId) {
      const box = $("#tailor-box");
      if (box) box.innerHTML = `<div class="notice info">${t.status === "running" ? "Claude sta lavorando al pacchetto…" : t.status === "done" ? "Pacchetto pronto." : "Qualcosa è andato storto: guarda il log."}</div>
        <pre class="log">${esc(t.log.slice(-14).join("\n"))}</pre>`;
    }
    if (location.hash.startsWith("#/attivita")) renderTasks();
    if (t.status === "running") return;
    clearInterval(state.pollers[taskId]);
    delete state.pollers[taskId];
    $("#task-dot").hidden = Object.keys(state.pollers).length === 0;
    toast(t.status === "done" ? `${t.label}: fatto` : `${t.label}: errore`, 4000);
    refreshStats();
    loadList();
    if (jobId !== null && state.detail?.id === jobId) { state.subtab = t.status === "done" ? "report" : state.subtab; loadDetail(jobId); }
  };
  state.pollers[taskId] = setInterval(tick, 2000);
  tick();
}

async function startCollect(only = "") {
  try {
    const t = await api("/api/collect", { method: "POST", body: only ? { only } : {} });
    toast("Raccolta avviata: la segui in Attività");
    followTask(t.id);
    renderTasks();
  } catch (e) { toast(e.message); }
}

async function renderTasks(openId) {
  const tasks = await api("/api/tasks");
  const ul = $("#task-list");
  ul.innerHTML = tasks.length ? tasks.map((t) => `
    <li data-task="${t.id}">
      <span class="tag ${t.status === "running" ? "accent" : t.status === "done" ? "good" : "bad"}">${t.status === "running" ? "in corso" : t.status === "done" ? "fatto" : "errore"}</span>
      <span><b>${esc(t.label)}</b><div class="last">${esc(t.last)}</div></span>
      <span class="small muted">${new Date(t.started * 1000).toLocaleTimeString("it-IT")}</span>
    </li>`).join("") : `<li style="cursor:default"><span></span><span class="muted">Niente avviato da quando hai aperto la dashboard.</span><span></span></li>`;
  $$("[data-task]", ul).forEach((li) => (li.onclick = () => showLog(li.dataset.task)));
  const current = openId || state.openLog;
  if (current) showLog(current);
}

async function showLog(id) {
  state.openLog = id;
  const t = await api(`/api/tasks/${id}`);
  const pre = $("#task-log");
  pre.hidden = false;
  const atBottom = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 20;
  pre.textContent = t.log.join("\n") || "…";
  if (atBottom) pre.scrollTop = pre.scrollHeight;
}

// ------------------------------------------------------------------ board
async function renderBoard() {
  const data = await api("/api/jobs?status=pipeline&min_score=0&limit=500&sort=recent");
  const cols = state.meta.pipeline;
  $("#board").innerHTML = cols.map((s) => {
    const items = data.items.filter((j) => j.status === s);
    return `<section class="column" aria-label="${STATUS[s]}">
      <h2><span>${STATUS[s]}</span><span class="muted">${items.length}</span></h2>
      ${items.length ? `<ul>${items.map((j) => `
        <li class="bcard" data-id="${j.id}" tabindex="0">
          <div class="t">${esc(j.title)}</div>
          <div class="s">${esc(j.company)} · ${flag(j.countries[0])} ${esc(j.location)}</div>
          <footer><span class="score ${scoreClass(j.score)}" style="width:36px;height:24px;font-size:12px">${j.score}</span>
          ${j.has_package ? `<span class="tag good">pacchetto</span>` : ""}</footer>
        </li>`).join("")}</ul>` : `<p class="empty-col">${s === "shortlisted" ? "Segna le offerte che ti piacciono come “Preferita”." : "Vuoto."}</p>`}
    </section>`;
  }).join("");
  $$(".bcard").forEach((c) => {
    const open = () => {
      state.filters.status = "all";
      syncFilterInputs();
      location.hash = `#/offerte/${c.dataset.id}`;
    };
    c.onclick = open;
    c.onkeydown = (e) => e.key === "Enter" && open();
  });
}

// ------------------------------------------------------------------ routing
async function route() {
  const [, view = "offerte", id] = location.hash.split("/");
  $$(".view").forEach((v) => (v.hidden = v.id !== `view-${view}`));
  $$(".tabs a").forEach((a) => a.classList.toggle("active", a.dataset.view === view));
  if (view === "pipeline") return renderBoard();
  if (view === "attivita") return renderTasks();
  if (!state.items.length || state.needsReload) { state.needsReload = false; await loadList(); }
  const jid = Number(id);
  if (jid && jid !== state.selected) selectJob(jid);
  else if (!state.selected && state.items[0] && window.innerWidth > 900) selectJob(state.items[0].id, { scroll: false });
}

function syncFilterInputs() {
  const f = state.filters;
  $("#f-q").value = f.q; $("#f-status").value = f.status; $("#f-track").value = f.track;
  $("#f-tier").value = f.tier; $("#f-level").value = f.level; $("#f-sort").value = f.sort;
  $("#f-min").value = f.min; $("#f-min-label").textContent = f.min;
  saveFilters();
  state.needsReload = true;
}

// ------------------------------------------------------------------ init
async function init() {
  state.meta = await api("/api/meta");
  syncFilterInputs();
  let debounce;
  const onFilter = () => {
    const f = state.filters;
    f.q = $("#f-q").value; f.status = $("#f-status").value; f.track = $("#f-track").value;
    f.tier = $("#f-tier").value; f.level = $("#f-level").value; f.sort = $("#f-sort").value; f.min = Number($("#f-min").value);
    $("#f-min-label").textContent = f.min;
    saveFilters();
    clearTimeout(debounce);
    debounce = setTimeout(() => loadList(), 200);
  };
  $$(".filters input, .filters select").forEach((el) => el.addEventListener("input", onFilter));
  $("#more").onclick = () => loadList(true);
  $("#job-list").addEventListener("click", (e) => {
    const li = e.target.closest(".job[data-id]");
    if (li) selectJob(Number(li.dataset.id), { scroll: false });
  });
  $("#btn-collect").onclick = () => startCollect("");
  $$("[data-collect]").forEach((b) => (b.onclick = () => startCollect(b.dataset.collect)));

  document.addEventListener("keydown", (e) => {
    if (!location.hash.startsWith("#/offerte") && location.hash) return;
    if (e.target.matches("input, textarea, select") || e.metaKey || e.ctrlKey) return;
    const idx = state.items.findIndex((x) => x.id === state.selected);
    if (e.key === "ArrowDown" || e.key === "j") { e.preventDefault(); const n = state.items[Math.min(idx + 1, state.items.length - 1)]; if (n) selectJob(n.id); }
    if (e.key === "ArrowUp" || e.key === "k") { e.preventDefault(); const p = state.items[Math.max(idx - 1, 0)]; if (p) selectJob(p.id); }
    if (state.selected && (e.key === "s" || e.key === "S")) setStatus(state.selected, state.detail?.status === "shortlisted" ? "new" : "shortlisted");
    if (state.selected && (e.key === "x" || e.key === "X")) setStatus(state.selected, "ignored");
  });

  window.addEventListener("hashchange", route);
  await refreshStats();
  await route();
  const running = (await api("/api/tasks")).filter((t) => t.status === "running");
  running.forEach((t) => followTask(t.id, t.job_id));
  setInterval(refreshStats, 60000);
}

init().catch((e) => toast(e.message, 6000));
