"""Render a CVModel to LaTeX with the Jinja template and compile it with pdflatex."""

from __future__ import annotations

import re
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import jinja2

from .select import CVModel

_LATEX_SPECIALS = {
    "\\": r"\textbackslash{}",
    "&": r"\&",
    "%": r"\%",
    "$": r"\$",
    "#": r"\#",
    "_": r"\_",
    "{": r"\{",
    "}": r"\}",
    "~": r"$\sim$",
    "^": r"\textasciicircum{}",
}
_UNICODE = {
    "×": r"$\times$",
    "→": r"$\rightarrow$",
    "≥": r"$\geq$",
    "≤": r"$\leq$",
    "±": r"$\pm$",
    "≈": r"$\approx$",
    "’": "'",
}
_SPECIALS_RE = re.compile("|".join(re.escape(k) for k in _LATEX_SPECIALS))


def latex_escape(text: str) -> str:
    """Escape plain text for LaTeX; supports **bold** and "quotes"."""
    out = _SPECIALS_RE.sub(lambda m: _LATEX_SPECIALS[m.group()], str(text))
    for char, repl in _UNICODE.items():
        out = out.replace(char, repl)
    out = re.sub(r'"([^"]*)"', r"``\1''", out)
    out = re.sub(r"\*\*(.+?)\*\*", r"\\textbf{\1}", out)
    out = out.replace("->", r"$\rightarrow$")
    return out


def _contact(c: dict[str, str]) -> str:
    text = latex_escape(c["text"])
    if c.get("url"):
        url = c["url"].replace("%", r"\%").replace("#", r"\#")
        return rf"\href{{{url}}}{{\underline{{{text}}}}}"
    return text


def to_context(model: CVModel) -> dict[str, Any]:
    sections = []
    for s in model.sections:
        if s["kind"] == "skills":
            sections.append({
                "kind": "skills",
                "title": latex_escape(s["title"]),
                "groups": [
                    {"label": latex_escape(g["label"]), "skills": [latex_escape(i) for i in g["items"]]}
                    for g in s["groups"]
                ],
            })
        else:
            sections.append({
                "kind": s["kind"],
                "title": latex_escape(s["title"]),
                "entries": [
                    {k: (latex_escape(v) if isinstance(v, str) and k != "dates" else v)
                     for k, v in e.items() if k != "bullets"}
                    | {"bullets": [latex_escape(b) for b in e["bullets"]]}
                    for e in s["entries"]
                ],
            })
    return {
        "header": {"name": latex_escape(model.header_name),
                   "contacts": [_contact(c) for c in model.contacts]},
        "summary_title": latex_escape(model.summary_title),
        "summary": latex_escape(model.summary),
        "sections": sections,
    }


def _env(template_path: Path) -> jinja2.Environment:
    return jinja2.Environment(
        loader=jinja2.FileSystemLoader(str(template_path.parent)),
        block_start_string=r"\BLOCK{",
        block_end_string="}",
        variable_start_string=r"\VAR{",
        variable_end_string="}",
        comment_start_string=r"\#{",
        comment_end_string="}",
        trim_blocks=True,
        lstrip_blocks=True,
        autoescape=False,
        undefined=jinja2.StrictUndefined,
    )


def render_tex(model: CVModel, template_path: Path) -> str:
    return _env(template_path).get_template(template_path.name).render(**to_context(model))


def render_letter(letter: dict[str, Any], name: str, contacts: list[dict[str, str]],
                  date_label: str, template_path: Path) -> str:
    """Letter spec -> LaTeX. Paragraphs are plain text (same **bold** / "quotes" rules as the CV)."""
    recipient = letter.get("recipient") or "Hiring Team"
    ctx = {
        "header": {"name": latex_escape(name), "contacts": [_contact(c) for c in contacts]},
        "date": latex_escape(date_label),
        "company": latex_escape(letter["company"]),
        "address": latex_escape(letter.get("address") or ""),
        "role": latex_escape(letter["role"]),
        "opening": latex_escape(letter.get("opening") or f"Dear {recipient},"),
        "paragraphs": [latex_escape(" ".join(str(par).split())) for par in letter["paragraphs"]],
        "closing": latex_escape(letter.get("closing") or "Kind regards,"),
    }
    return _env(template_path).get_template(template_path.name).render(**ctx)


@dataclass
class CompileResult:
    pdf: Path
    pages: int | None


def compile_pdf(tex_path: Path, keep_aux: bool = False) -> CompileResult:
    if shutil.which("pdflatex") is None:
        raise RuntimeError("pdflatex not found: install MacTeX or BasicTeX")
    tex_path = Path(tex_path).resolve()
    out_dir = tex_path.parent
    proc = subprocess.run(
        ["pdflatex", "-interaction=nonstopmode", "-halt-on-error",
         f"-output-directory={out_dir}", tex_path.name],
        cwd=out_dir, capture_output=True, text=True, errors="replace",
    )
    log_path = tex_path.with_suffix(".log")
    log = log_path.read_text(errors="replace") if log_path.exists() else proc.stdout
    if proc.returncode != 0:
        errors = [line for line in log.splitlines() if line.startswith("!")]
        raise RuntimeError("pdflatex failed:\n" + "\n".join(errors[:10] or log.splitlines()[-20:]))
    match = re.search(r"Output written on .*?\((\d+) pages?", log, re.S)
    if not keep_aux:
        for ext in (".aux", ".log", ".out"):
            tex_path.with_suffix(ext).unlink(missing_ok=True)
    return CompileResult(pdf=tex_path.with_suffix(".pdf"), pages=int(match.group(1)) if match else None)
