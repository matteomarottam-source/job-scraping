"""Grounding check for free text (cover letter, ATS answers, outreach messages).

The CV builder checks bullets by id; free text has no ids, so the check is on numbers:
every number must appear in the master profile (or in the job posting given as context),
and numbers marked confidential are refused unless the company has agreed.
"""

from __future__ import annotations

import re

from .master import Master, flatten_text
from .select import all_confidential_numbers, numbers_in

# Numbers that are not claims: list markers and years around now.
_HARMLESS = {"0", "1", "2"} | {str(y) for y in range(2019, 2031)}
_PLACEHOLDER = re.compile(r"\[[^\]]*\]")


def check_text(text: str, master: Master, context: str = "", allow_confidential: bool = False) -> list[str]:
    """Problems found in `text`; an empty list means every number is grounded."""
    text = _PLACEHOLDER.sub(" ", text)          # [DA COMPLETARE: ...] is for the user, not a claim
    # markdown headings are notes for the user ("sotto i 300 caratteri"), not claims
    text = "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))
    found = numbers_in(text)
    master_numbers = numbers_in(flatten_text(master.data))
    context_numbers = numbers_in(context)
    problems: list[str] = []
    invented = sorted(found - master_numbers - context_numbers - _HARMLESS)
    if invented:
        problems.append(f"numeri che non sono nel master profile né nell'annuncio: {invented}")
    if not allow_confidential:
        leaked = sorted((found & all_confidential_numbers(master)) - context_numbers)
        if leaked:
            problems.append(f"numeri riservati (serve l'ok dell'azienda): {leaked}")
    return problems
