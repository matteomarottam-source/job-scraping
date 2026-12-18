# jobhunt

A personal job-search assistant for internships and junior roles in AI and data science across Europe.
It collects postings, scores them against your profile, and prepares a tailored application package for each
one: CV, cover letter, ready-to-paste form answers, outreach messages and a fit report. You review and send
everything yourself.

The writing runs on a [Claude Code](https://claude.com/claude-code) subscription through a project skill,
`/tailor`. It needs no API key. Everything else is local Python: a SQLite database, rule-based scoring and LaTeX.

## What it does

| Step | How |
|---|---|
| **Collect** | Public job-board APIs of ~100 companies (Greenhouse, Lever, Ashby, Workable, SmartRecruiters), plus LinkedIn and Indeed through [JobSpy](https://github.com/speedyapply/JobSpy) as a guest, never logged in, at low volume. |
| **Score** | Transparent rules (no LLM): seniority, role type, location, skills in the text, language requirements, duration, start date, visa, unpaid. Every point has a written reason. |
| **Track** | A local dashboard with a pipeline from new to shortlisted, prepared, applied, interview and offer, plus notes and a weekly application target. |
| **Tailor** | The `/tailor` skill writes a one-page CV, a cover letter, form answers, outreach messages and a fit report for one posting. |
| **Stay honest** | Every CV bullet comes from a master profile that you write. The builder rejects unknown ids, invented numbers, skills that are not in the profile, and numbers marked confidential. |

## Getting started

Requirements: [uv](https://docs.astral.sh/uv/) and a LaTeX distribution with `pdflatex` (MacTeX or BasicTeX).
Claude Code is needed only for `/tailor`.

```bash
git clone https://github.com/matteomarottam-source/job-scraping.git
cd job-scraping
uv sync --extra jobspy
```

Write your master profile. The example uses a fictional person; copy it and replace everything:

```bash
mkdir -p cv/master/profiles
cp cv/example/master_profile.yaml cv/master/master_profile.yaml
cp cv/example/profiles/example.yaml cv/master/profiles/ai_eng.yaml
uv run jobhunt-cv build cv/master/profiles/ai_eng.yaml
```

Then collect postings and open the dashboard:

```bash
uv run jobhunt-jobs collect
uv run jobhunt
```

The dashboard opens at http://127.0.0.1:8765. It listens on your machine only.

## Daily use

1. **Collect**, once or twice a week: the *Raccogli offerte* button, or `uv run jobhunt-jobs collect`.
2. **Triage** the list. Use the arrow keys to move, `S` to shortlist and `X` to dismiss. A LinkedIn posting
   arrives without its description, so paste the text in to get a full score.
3. **Prepare** a package: *Prepara pacchetto con Claude* in the dashboard, or `/tailor <id>` in Claude Code.
4. **Review** the CV and the letter in the dashboard. Copy each answer and message, then apply on the
   company's site.
5. **Mark the posting as sent.** The header shows applications sent in the last 7 days against the
   weekly target.

## Commands

| Command | What it does |
|---|---|
| `uv run jobhunt` | Dashboard (`--port`, `--no-browser`) |
| `uv run jobhunt-jobs collect` | Fetch postings (`--only ats` or `--only jobspy`) |
| `uv run jobhunt-jobs list --min-score 70` | Best matches in the terminal |
| `uv run jobhunt-jobs show <id>` | One posting with its score reasons |
| `uv run jobhunt-jobs set <id> applied` | Change status (`new` `shortlisted` `prepared` `applied` `interview` `offer` `rejected` `ignored`) |
| `uv run jobhunt-jobs prepare <id>` | Create the application folder (used by `/tailor`) |
| `uv run jobhunt-jobs discover <slug>` | Find which public ATS a company uses |
| `uv run jobhunt-jobs export offers.csv` | CSV export |
| `uv run jobhunt-cv build <spec.yaml>` | Build a CV from a selection spec |
| `uv run jobhunt-cv letter <letter.yaml> --job job.md` | Build a cover letter |
| `uv run jobhunt-cv ground <file.md> --job job.md` | Check that every number in a text is grounded |

## Layout

```
config/companies.yaml     companies and their public ATS boards
config/search.yaml        LinkedIn/Indeed search terms and locations (rotated across runs)
cv/example/               a fictional master profile to start from
cv/templates/             LaTeX templates for the CV and the cover letter
src/jobhunt/jobs/         collection, scoring, SQLite
src/jobhunt/cv/           grounded CV builder, cover letter, grounding check
src/jobhunt/app/          dashboard (FastAPI + vanilla JS)
design-system/jobhunt/    dashboard design system (generated with UI UX Pro Max)
.claude/skills/tailor/    the /tailor skill
```

Personal data never enters the repository. `cv/master/`, `data/` and `output/` are git-ignored.

## Notes

- Be gentle with job sites. The tool fetches one request per second per host. When LinkedIn answers
  429, the tool stops calling it until the next run.
- Scoring rules and the target-country tiers in `src/jobhunt/jobs/score.py` reflect one person's search.
  Adapt them to yours.
- The CV template is based on [Jake Gutierrez's resume](https://github.com/jakegut/resume) (MIT).

## Tests

```bash
uv run pytest
```
