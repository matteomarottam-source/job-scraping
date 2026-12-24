"""Polite JSON fetching: per-host throttle, retries with backoff, generic User-Agent."""

from __future__ import annotations

import json
import random
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import certifi

USER_AGENT = "Mozilla/5.0 (compatible; jobhunt/0.1; personal job search)"
MIN_INTERVAL = 1.0  # seconds between two requests to the same host

_SSL = ssl.create_default_context(cafile=certifi.where())
_lock = threading.Lock()
_next_slot: dict[str, float] = {}


class FetchError(Exception):
    def __init__(self, url: str, status: int | None = None, detail: str = ""):
        self.url, self.status = url, status
        super().__init__(f"{status or 'network error'} {detail} {url}".strip())


def _throttle(host: str) -> None:
    with _lock:
        now = time.monotonic()
        slot = max(now, _next_slot.get(host, 0.0))
        _next_slot[host] = slot + MIN_INTERVAL
    if slot > now:
        time.sleep(slot - now)


def _get(url: str, params: dict | None, timeout: float, retries: int, accept: str,
         headers: dict | None = None, body: bytes | None = None) -> bytes:
    if params:
        url = f"{url}?{urllib.parse.urlencode(params)}"
    host = urllib.parse.urlsplit(url).netloc
    for attempt in range(retries + 1):
        _throttle(host)
        req = urllib.request.Request(url, data=body, headers={"User-Agent": USER_AGENT, "Accept": accept, **(headers or {})})
        try:
            with urllib.request.urlopen(req, timeout=timeout, context=_SSL) as resp:
                return resp.read()
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and attempt < retries:
                retry_after = e.headers.get("Retry-After", "")
                wait = float(retry_after) if retry_after.isdigit() else 2 ** (attempt + 1)
                time.sleep(min(wait, 60) + random.random())
                continue
            raise FetchError(url, e.code) from None
        except (urllib.error.URLError, TimeoutError) as e:
            if attempt < retries:
                time.sleep(2 ** (attempt + 1) + random.random())
                continue
            raise FetchError(url, None, type(e).__name__) from None
    raise FetchError(url)


def post_json(url: str, payload: dict, timeout: float = 30, retries: int = 3):
    """A search that some boards only take as POST. It changes nothing on their side."""
    raw = _get(url, None, timeout, retries, "application/json", {"Content-Type": "application/json"},
               json.dumps(payload).encode())
    try:
        return json.loads(raw.decode("utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise FetchError(url, None, "not JSON") from None


def get_json(url: str, params: dict | None = None, timeout: float = 30, retries: int = 3,
             headers: dict | None = None):
    raw = _get(url, params, timeout, retries, "application/json", headers)
    try:
        return json.loads(raw.decode("utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise FetchError(url, None, "not JSON") from None


def get_text(url: str, params: dict | None = None, timeout: float = 30, retries: int = 3) -> str:
    return _get(url, params, timeout, retries, "application/rss+xml, application/xml, text/xml, */*").decode("utf-8", "replace")
