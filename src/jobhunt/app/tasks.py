"""Background tasks started from the dashboard (collect, /tailor), one subprocess each.

Logs are kept in memory and in data/tasks/<id>.log, so the page can follow them live.
"""

from __future__ import annotations

import json
import subprocess
import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
LOG_DIR = ROOT / "data" / "tasks"

# What the agent may do when /tailor runs unattended: only the project's own commands and files.
TAILOR_TOOLS = [
    "Read", "Write", "Edit", "Glob", "Grep",
    "Bash(uv run jobhunt-jobs:*)", "Bash(uv run jobhunt-cv:*)", "Bash(ls:*)",
]
TAILOR_PROMPT = (
    "/tailor {id}\n\n"
    "Sei avviato dalla dashboard, in modalità non interattiva: non puoi fare domande. "
    "Se manca la descrizione dell'annuncio fermati e scrivilo. Se trovi un segnale bloccante, prepara "
    "comunque il pacchetto e mettilo in cima a report.md."
)


@dataclass
class Task:
    id: str
    kind: str               # "collect" | "tailor"
    label: str
    job_id: int | None = None
    status: str = "running"  # running | done | failed
    started: float = field(default_factory=time.time)
    finished: float | None = None
    lines: list[str] = field(default_factory=list)

    def public(self, with_log: bool = False) -> dict:
        d = {k: getattr(self, k) for k in ("id", "kind", "label", "job_id", "status", "started", "finished")}
        d["last"] = self.lines[-1] if self.lines else ""
        if with_log:
            d["log"] = self.lines[-400:]
        return d


class TaskRunner:
    def __init__(self, root: Path = ROOT):
        self.root = root
        self.tasks: dict[str, Task] = {}
        self._lock = threading.Lock()
        self._n = 0

    # -- public -------------------------------------------------------------
    def running(self, kind: str | None = None, job_id: int | None = None) -> Task | None:
        for t in self.tasks.values():
            if t.status == "running" and (kind is None or t.kind == kind) and (job_id is None or t.job_id == job_id):
                return t
        return None

    def start_collect(self, only: str | None = None) -> Task:
        cmd = [sys.executable, "-m", "jobhunt.jobs.cli", "collect"]
        if only:
            cmd += ["--only", only]
        label = "Raccolta offerte" + (f" ({only})" if only else "")
        return self._start("collect", label, cmd, None, parse_json=False)

    def start_tailor(self, job_id: int, claude_bin: str = "claude") -> Task:
        cmd = [claude_bin, "-p", TAILOR_PROMPT.format(id=job_id),
               "--output-format", "stream-json", "--verbose",
               "--permission-mode", "acceptEdits", "--allowedTools", *TAILOR_TOOLS]
        return self._start("tailor", f"Pacchetto per #{job_id}", cmd, job_id, parse_json=True)

    def list(self) -> list[dict]:
        return [t.public() for t in sorted(self.tasks.values(), key=lambda t: -t.started)]

    # -- internals ------------------------------------------------------------
    def _start(self, kind: str, label: str, cmd: list[str], job_id: int | None, parse_json: bool) -> Task:
        with self._lock:
            self._n += 1
            task = Task(id=f"{int(time.time())}-{self._n}", kind=kind, label=label, job_id=job_id)
            self.tasks[task.id] = task
        threading.Thread(target=self._run, args=(task, cmd, parse_json), daemon=True).start()
        return task

    def _emit(self, task: Task, line: str, log) -> None:
        line = line.rstrip()
        if not line:
            return
        task.lines.append(line)
        log.write(line + "\n")
        log.flush()

    def _run(self, task: Task, cmd: list[str], parse_json: bool) -> None:
        LOG_DIR.mkdir(parents=True, exist_ok=True)
        with open(LOG_DIR / f"{task.id}.log", "w", encoding="utf-8") as log:
            try:
                proc = subprocess.Popen(cmd, cwd=self.root, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                        text=True, errors="replace", bufsize=1)
            except FileNotFoundError:
                self._emit(task, f"Comando non trovato: {cmd[0]}", log)
                task.status, task.finished = "failed", time.time()
                return
            assert proc.stdout is not None
            for raw in proc.stdout:
                for line in (describe_event(raw) if parse_json else [raw]):
                    self._emit(task, line, log)
            code = proc.wait()
            task.status = "done" if code == 0 else "failed"
            if code:
                self._emit(task, f"Terminato con codice {code}", log)
            task.finished = time.time()


def describe_event(raw: str) -> list[str]:
    """One line of `claude -p --output-format stream-json` -> readable progress lines."""
    try:
        ev = json.loads(raw)
    except json.JSONDecodeError:
        return [raw]
    out: list[str] = []
    if ev.get("type") == "assistant":
        for block in (ev.get("message") or {}).get("content") or []:
            if block.get("type") == "text" and block.get("text", "").strip():
                out.append(block["text"].strip())
            elif block.get("type") == "tool_use":
                inp = block.get("input") or {}
                detail = inp.get("command") or inp.get("file_path") or inp.get("pattern") or ""
                out.append(f"→ {block.get('name')}: {detail}"[:300])
    elif ev.get("type") == "result":
        out.append("✓ Finito" if not ev.get("is_error") else "✗ Errore: " + str(ev.get("result", ""))[:300])
        if ev.get("num_turns"):
            out.append(f"{ev['num_turns']} passaggi")
    return out
