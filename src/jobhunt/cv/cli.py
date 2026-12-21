"""Command line: build CVs and cover letters, and check free text against the master profile.

    uv run jobhunt-cv build cv/master/profiles/ai_eng.yaml
    uv run jobhunt-cv check cv/master/profiles/ai_eng.yaml
    uv run jobhunt-cv letter output/candidature/42_x/letter.yaml --job output/candidature/42_x/job.md
    uv run jobhunt-cv ground answers.md outreach.md --job job.md
    uv run jobhunt-cv extract cv.pdf --out cv.txt     # plain text of an uploaded CV
"""

from __future__ import annotations

import argparse
import datetime as dt
import re
import sys
from pathlib import Path

import yaml

from .. import paths
from .ground import check_text
from .i18n import long_date
from .master import load_master
from .render import compile_pdf, render_letter, render_tex
from .select import SpecError, _Builder, build_cv

DEFAULT_MASTER = paths.master_path()
DEFAULT_TEMPLATE = paths.APP / "cv" / "templates" / "resume_a4.tex.j2"
LETTER_TEMPLATE = paths.APP / "cv" / "templates" / "cover_letter_a4.tex.j2"
LETTER_MAX_WORDS = 400


def _slug(text: str) -> str:
    return re.sub(r"[^A-Za-z0-9]+", "_", text).strip("_")


def _compile(tex_path: Path, keep_aux: bool, what: str) -> int:
    try:
        result = compile_pdf(tex_path, keep_aux=keep_aux)
    except RuntimeError as exc:
        print(exc, file=sys.stderr)
        return 1
    print(f"PDF: {result.pdf}")
    if result.pages and result.pages > 1:
        print(f"warning: the {what} is {result.pages} pages long; shorten it to fit one page", file=sys.stderr)
        return 3
    return 0


def cmd_cv(args) -> int:
    master = load_master(args.master)
    spec = yaml.safe_load(args.spec.read_text(encoding="utf-8"))
    try:
        model = build_cv(master, spec, allow_confidential=args.allow_confidential)
    except SpecError as exc:
        print(f"Spec rejected ({len(exc.errors)} problems):\n{exc}", file=sys.stderr)
        return 2
    for warning in model.warnings:
        print(f"warning: {warning}", file=sys.stderr)
    if args.command == "check":
        print("Spec OK: every bullet, number and skill is grounded in the master profile.")
        return 0
    out_dir = args.out or paths.output_dir() / args.spec.stem
    out_dir.mkdir(parents=True, exist_ok=True)
    tex_path = out_dir / f"{_slug(model.header_name)}_CV.tex"
    tex_path.write_text(render_tex(model, args.template), encoding="utf-8")
    return _compile(tex_path, args.keep_aux, "CV")


def _context(job: Path | None) -> str:
    return job.read_text(encoding="utf-8") if job else ""


def cmd_letter(args) -> int:
    master = load_master(args.master)
    letter = yaml.safe_load(args.spec.read_text(encoding="utf-8"))
    missing = [k for k in ("company", "role", "paragraphs") if not letter.get(k)]
    if missing:
        print(f"Letter rejected: missing {missing}", file=sys.stderr)
        return 2
    body = "\n".join(str(p) for p in letter["paragraphs"])
    problems = check_text(body + " " + str(letter.get("opening", "")), master, _context(args.job),
                          args.allow_confidential)
    if problems:
        print("Letter rejected:\n" + "\n".join(f"- {p}" for p in problems), file=sys.stderr)
        return 2
    words = len(body.split())
    if words > LETTER_MAX_WORDS:
        print(f"warning: {words} words; recruiters skim, aim for {LETTER_MAX_WORDS} or fewer", file=sys.stderr)
    builder = _Builder(master, args.allow_confidential, dt.date.today())
    contacts = builder.contacts(letter.get("header", ["phone", "email", "linkedin", "github", "location"]),
                                letter.get("header_location"))
    if builder.errors:
        print("Letter rejected:\n" + "\n".join(f"- {e}" for e in builder.errors), file=sys.stderr)
        return 2
    today = dt.date.today()
    date_label = letter.get("date") or long_date(today, letter.get("lang", "en"))
    name = str(master.personal.get("name", ""))
    out_dir = args.out or args.spec.parent
    out_dir.mkdir(parents=True, exist_ok=True)
    tex_path = out_dir / f"{_slug(name)}_Cover_Letter.tex"
    tex_path.write_text(render_letter(letter, name, contacts, str(date_label), LETTER_TEMPLATE), encoding="utf-8")
    print(f"{words} words")
    return _compile(tex_path, args.keep_aux, "letter")


def cmd_ground(args) -> int:
    master = load_master(args.master)
    context = _context(args.job)
    bad = 0
    for path in args.files:
        problems = check_text(path.read_text(encoding="utf-8"), master, context, args.allow_confidential)
        for p in problems:
            print(f"{path.name}: {p}", file=sys.stderr)
        bad += bool(problems)
        if not problems:
            print(f"{path.name}: OK")
    return 2 if bad else 0


def cmd_extract(args) -> int:
    """Plain text of a CV (PDF, .tex, .txt, .md), so any agent CLI can read it."""
    suffix = args.file.suffix.lower()
    if suffix == ".pdf":
        from pypdf import PdfReader
        try:
            text = "\n\n".join(page.extract_text() or "" for page in PdfReader(args.file).pages)
        except Exception as exc:  # a broken or encrypted PDF
            print(f"Non riesco a leggere il PDF: {exc}", file=sys.stderr)
            return 1
    elif suffix in (".tex", ".txt", ".md"):
        text = args.file.read_text(encoding="utf-8", errors="replace")
    else:
        print("Formato non supportato: usa PDF, .tex, .txt o .md", file=sys.stderr)
        return 2
    text = re.sub(r"[ \t]+\n", "\n", text).strip() + "\n"
    if len(text.split()) < 30:
        print("Il file non contiene testo leggibile (è una scansione?): esporta il CV come PDF di testo",
              file=sys.stderr)
        return 3
    if args.out:
        args.out.write_text(text, encoding="utf-8")
        print(f"Testo: {args.out} ({len(text.split())} parole)")
    else:
        sys.stdout.write(text)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="jobhunt-cv", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--master", type=Path, default=DEFAULT_MASTER)
    common.add_argument("--allow-confidential", action="store_true",
                        help="allow numbers marked confidential (only after the company agrees)")
    sub = parser.add_subparsers(dest="command", required=True)

    for name, helptext in (("build", "build the CV PDF"), ("check", "only validate the spec")):
        c = sub.add_parser(name, parents=[common], help=helptext)
        c.add_argument("spec", type=Path, help="selection spec (YAML or JSON)")
        c.add_argument("--template", type=Path, default=DEFAULT_TEMPLATE)
        c.add_argument("--out", type=Path, help="output folder (default: output/<spec name>)")
        c.add_argument("--keep-aux", action="store_true", help="keep LaTeX .log/.aux files")
        c.set_defaults(func=cmd_cv)

    lt = sub.add_parser("letter", parents=[common], help="build a cover letter PDF from letter.yaml")
    lt.add_argument("spec", type=Path)
    lt.add_argument("--job", type=Path, help="job.md: its numbers count as grounded")
    lt.add_argument("--out", type=Path, help="output folder (default: the spec's folder)")
    lt.add_argument("--keep-aux", action="store_true")
    lt.set_defaults(func=cmd_letter)

    gr = sub.add_parser("ground", parents=[common], help="check numbers in free-text files")
    gr.add_argument("files", type=Path, nargs="+")
    gr.add_argument("--job", type=Path, help="job.md: its numbers count as grounded")
    gr.set_defaults(func=cmd_ground)

    ex = sub.add_parser("extract", help="plain text of an uploaded CV")
    ex.add_argument("file", type=Path)
    ex.add_argument("--out", type=Path)
    ex.set_defaults(func=cmd_extract)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
