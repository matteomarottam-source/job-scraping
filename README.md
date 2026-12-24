# jobhunt

A personal job-search assistant for internships and junior roles across Europe, for any engineer: mechanical,
aerospace, biomedical, electronic, civil, industrial, software, data or AI, and for consulting, operations and
finance too. You choose the roles; none of them is the default. Any other job works with roles of your own.
It collects postings, scores them against your profile, and prepares a tailored application package for each
one: CV, cover letter, ready-to-paste form answers, outreach messages and a fit report. You review and send
everything yourself.

The writing runs on the subscription you already have, through an agent CLI:
[Claude Code](https://claude.com/claude-code), Codex CLI or Gemini CLI (the last two are experimental). It needs no
API key. Everything else is local: a Python engine (collection, rule-based scoring, LaTeX)
on a SQLite database, and a TypeScript app (React, Tailwind, shadcn/ui, Hono) to use it day to day.

## What it does

| Step | How |
|---|---|
| **Collect** | Public job-board APIs of ~215 companies (Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Teamtailor, Workday), the German public job board, plus LinkedIn and Indeed through [JobSpy](https://github.com/speedyapply/JobSpy) as a guest, never logged in, at low volume. Dedicated searches cover the industries you care about (sport and football, music, film), in their own rotation. |
| **Score** | Transparent rules (no LLM): seniority, role type, location, skills in the text, language requirements, duration, start date, visa, unpaid, and a bonus for the industries you love. Every offer gets an industry (sport, music, film, gaming, AI, tech, finance, consulting, mobility, aerospace, energy, health, consumer, industry, public), from the company name, the title or the text. Every point has a written reason. |
| **Track** | A local app: today's next steps, offers grouped by industry, an inbox of offers to triage, and the application pipeline (to prepare, ready to send, sent, interview, outcome) with notes and a weekly target. Accepted offers are prepared by Claude on their own, one at a time. |
| **Tailor** | The `/tailor` skill writes a one-page CV, a cover letter, form answers, outreach messages and a fit report for one posting. |
| **Stay honest** | Every CV bullet comes from a master profile that you write. The builder rejects unknown ids, invented numbers, skills that are not in the profile, and numbers marked confidential. |

## Install it (for friends)

One command installs everything (Git, Node.js, uv, Tectonic for the PDFs, and the agent CLI you choose), puts the
app in `~/jobhunt` and your data in `~/jobhunt-data`, and adds a *jobhunt* icon to the desktop.

**Mac**: open Terminal and paste

```bash
curl -fsSL https://raw.githubusercontent.com/matteomarottam-source/job-scraping/main/install.sh | bash
```

**Windows 10/11**: open PowerShell and paste

```powershell
irm https://raw.githubusercontent.com/matteomarottam-source/job-scraping/main/install.ps1 | iex
```

Then log in to the agent once (type `claude`, `codex` or `gemini` in a terminal), open *jobhunt* from the desktop,
and in **Impostazioni** upload your CV. The agent builds your profile from it and asks a few written questions to
complete it; your answers make the CVs stronger. Check what you are looking for (roles, countries, languages,
industries) and save: offers are rescored to match. Run the same command again to update the app; your data stays
where it is.

## Getting started (from the source)

Requirements: [uv](https://docs.astral.sh/uv/), [Node.js](https://nodejs.org/) 22.13 or newer and a LaTeX
distribution (`pdflatex` from MacTeX/BasicTeX, or [Tectonic](https://tectonic-typesetting.github.io/)). An agent CLI
(Claude Code, Codex or Gemini) is needed only to write profiles and packages.

```bash
git clone https://github.com/matteomarottam-source/job-scraping.git
cd job-scraping
npm run setup        # installs the app (web/) and the Python engine
```

Build your profile from the app (*Impostazioni*, upload your CV), or write the master profile by hand. The example
uses a fictional person; copy it and replace everything:

```bash
mkdir -p cv/master/profiles
cp cv/example/master_profile.yaml cv/master/master_profile.yaml
cp cv/example/profiles/example.yaml cv/master/profiles/ai_eng.yaml
uv run jobhunt-cv build cv/master/profiles/ai_eng.yaml
```

Then open the app:

```bash
npm start
```

It opens at http://jobhunt.localhost:8765 (the same as http://127.0.0.1:8765) and listens on your machine only. Press *Cerca nuove offerte* for the first
collection (about 10 minutes).

## Daily use

The *Oggi* page always says what to do next.

1. **Collect**, once or twice a week: *Cerca nuove offerte*.
2. **Triage** in *Offerte*: ✓ if it interests you, ✗ if not (keys `S` and `X`, arrows to move, every change
   can be undone). A LinkedIn posting arrives without its description: open it and paste the text.
3. **Prepare** in *Candidature*: *Prepara con Claude* (or `/tailor <id>` in Claude Code). It takes 3–5 minutes.
4. **Review and send**: read the CV and the letter, copy the ready answers into the company's form, then press
   *Ho inviato*. If the analysis found a blocker, it is shown before you send.
5. **Follow up**: mark interviews and outcomes. The sidebar counts applications sent this week.

## Commands

| Command | What it does |
|---|---|
| `npm start` | Build and open the app (`npm run dev` while changing the UI) |
| `uv run jobhunt-jobs collect` | Fetch postings (`--only ats` or `--only jobspy`) |
| `uv run jobhunt-jobs list --min-score 70` | Best matches in the terminal |
| `uv run jobhunt-jobs show <id>` | One posting with its score reasons |
| `uv run jobhunt-jobs set <id> applied` | Change status (`new` `shortlisted` `prepared` `applied` `interview` `offer` `rejected` `ignored`) |
| `uv run jobhunt-jobs prepare <id>` | Create the application folder (used by `/tailor`) |
| `pbpaste \| uv run jobhunt-jobs describe <id>` | Save a posting's description and rescore it |
| `uv run jobhunt-jobs discover <slug>` | Find which public ATS a company uses |
| `uv run jobhunt-jobs export offers.csv` | CSV export |
| `uv run jobhunt-cv build <spec.yaml>` | Build a CV from a selection spec |
| `uv run jobhunt-cv letter <letter.yaml> --job job.md` | Build a cover letter |
| `uv run jobhunt-cv ground <file.md> --job job.md` | Check that every number in a text is grounded |
| `uv run jobhunt-cv extract <cv.pdf>` | Plain text of a CV (used by the onboarding) |
| `uv run jobhunt-jobs where` | Where your data lives |
| `uv run jobhunt-jobs prefs` | Your preferences, with every default filled in |

## Layout

```
config/companies.yaml     companies and their public ATS boards
config/search.yaml        LinkedIn/Indeed search terms, locations and per-industry searches (rotated across runs)
cv/example/               a fictional master profile to start from
cv/templates/             LaTeX templates for the CV and the cover letter
src/jobhunt/jobs/         collection, scoring, SQLite
src/jobhunt/cv/           grounded CV builder, cover letter, grounding check
src/jobhunt/prefs.py      what you are looking for (settings.json): roles, countries, languages, industries
web/                      the app: React + Tailwind + shadcn/ui (src/), Hono API on SQLite (server/)
design-system/jobhunt/    design system (generated with UI UX Pro Max)
.claude/skills/tailor/    /tailor: one application package
.claude/skills/onboard/   /onboard: the profile from an uploaded CV and a written interview
AGENTS.md, GEMINI.md      the same skills, for Codex and Gemini
install.sh, install.ps1   one-command install for Mac and Windows
```

Your data lives in one folder, kept apart from the code: `$JOBHUNT_HOME`, or `~/jobhunt-data`, or the repository
itself when it already holds `data/` or `cv/master/` (the original setup):

```
settings.json        preferences (written by Impostazioni)
data/jobs.db         offers and their status
cv/master/           master profile and base CV specs
cv/originali/        the CVs you uploaded
onboarding/          interview questions and your answers
output/candidature/  one folder per application package
```

Personal data never enters the repository: all of the above is git-ignored.

## Notes

- Be gentle with job sites. The tool fetches one request per second per host. When LinkedIn answers
  429, the tool stops calling it until the next run.
- What counts as a good match (roles in order of priority, countries, languages, industries, start year,
  skills) comes from *Impostazioni*. The rules themselves are in `src/jobhunt/jobs/score.py`.
- Codex and Gemini run with their own sandboxes and permission flags (`web/server/agents.ts`). They are untested
  beyond their command lines: try one package before trusting a batch.
- The CV template is based on [Jake Gutierrez's resume](https://github.com/jakegut/resume) (MIT).

## Tests

```bash
npm test             # app (Vitest) and engine (pytest)
```
