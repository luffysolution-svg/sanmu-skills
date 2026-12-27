"""ai4scholar HTTP transport, credentials and bounded retries."""
from __future__ import annotations
import base64
import json
import math
import mimetypes
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request
from _core import (InputError, now)
from _providers import (MAX_ATTEMPTS, RequestBudget, SourceError)

BASE_URL = "https://ai4scholar.net"


def require_api_key(client):
    key = (client.env.get("AI4SCHOLAR_API_KEY") or "").strip()
    if not key:
        s2_cand = (client.env.get("S2_API_KEY") or client.env.get("SEMANTIC_SCHOLAR_API_KEY") or "").strip()
        if s2_cand.startswith("sk-user-"):
            key = s2_cand
    if not key:
        raise InputError("AI4SCHOLAR_API_KEY is not configured")
    return key


def _extract_credits(headers):
    if not isinstance(headers, dict):
        return {}
    lower = {str(k).lower(): v for k, v in headers.items()}
    info = {}
    for hdr, key in (("x-credits-charged", "charged"), ("x-credits-remaining", "remaining")):
        raw = lower.get(hdr)
        if raw is not None:
            try:
                val = float(raw)
                if math.isfinite(val):
                    info[key] = int(val) if val.is_integer() else val
            except (ValueError, TypeError):
                pass
    return info


def request_ai4scholar(client, method, path, *, params=None, payload=None, timeout=40, sse=False):
    api_key = require_api_key(client)
    url = BASE_URL + path + (("?" + urlencode(params)) if params else "")
    headers = {
        "User-Agent": "sanmu-paper-search/1.7 (AI4Scholar; Python stdlib)",
        "Authorization": f"Bearer {api_key}",
        "Accept": "text/event-stream" if sse else "application/json",
    }
    if sse:
        headers["Accept-Encoding"] = "identity"
    body_bytes = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        body_bytes = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")

    attempts = 1 if sse or path.startswith("/api/proxy/nano/") else MAX_ATTEMPTS
    budget = RequestBudget(client, "ai4scholar", api_key, 0.05, attempts=attempts)
    for attempt in range(budget.attempts):
        budget.wait()
        status, resp_headers, raw_text = None, {}, ""
        try:
            req = Request(url, data=body_bytes, headers=headers, method=method)
            with client.open_request(req, timeout=timeout) as resp:
                status = resp.status
                resp_headers = dict(resp.headers)
                raw_bytes = resp.read(32 * 1024 * 1024 + 1)
                if len(raw_bytes) > 32 * 1024 * 1024:
                    raise SourceError("AI4Scholar response exceeds 32 MiB limit", status)
                raw_text = raw_bytes.decode("utf-8", errors="replace")
        except HTTPError as exc:
            status = exc.code
            resp_headers = dict(exc.headers or {})
            raw_text = exc.read(1024 * 1024).decode("utf-8", errors="replace")
        except (URLError, OSError, TimeoutError) as exc:
            detail = client.redactor.text(str(exc))
            client.raw.append({
                "provider": "ai4scholar",
                "url": client.redactor.text(url),
                "method": method,
                "attempt": attempt + 1,
                "status": None,
                "error": detail,
                "retrieved_at": now(),
            })
            raise SourceError("AI4Scholar network error: " + detail) from exc

        credits = _extract_credits(resp_headers)
        if sse and status is not None and 200 <= status < 300:
            event_type = ""
            result_data = None
            error_msg = None
            for line in raw_text.splitlines():
                line = line.strip()
                if not line:
                    event_type = ""
                    continue
                if line.startswith("event:"):
                    event_type = line[6:].strip()
                elif line.startswith("data:"):
                    data_str = line[5:].strip()
                    if not data_str:
                        continue
                    try:
                        frame = json.loads(data_str)
                    except ValueError:
                        continue
                    if event_type == "result":
                        result_data = frame
                    elif event_type == "error":
                        error_msg = frame.get("message") if isinstance(frame, dict) else str(frame)
            audit_body = result_data if result_data is not None else {"sse_error": error_msg, "preview": raw_text[:600]}
            client.raw.append(client.redactor.clean({
                "provider": "ai4scholar",
                "url": url,
                "method": method,
                "attempt": attempt + 1,
                "status": status,
                "credits": credits,
                "body": audit_body,
                "retrieved_at": now(),
            }))
            if error_msg:
                raise SourceError(f"AI4Scholar Auto-Cite error: {error_msg}", status)
            if result_data is None:
                raise SourceError("AI4Scholar SSE stream ended without a result event", status)
            return result_data, credits

        try:
            parsed = json.loads(raw_text)
            json.dumps(parsed, allow_nan=False)
        except (ValueError, TypeError):
            parsed = {"unparsed_body": raw_text[:1000]}

        client.raw.append(client.redactor.clean({
            "provider": "ai4scholar",
            "url": url,
            "method": method,
            "attempt": attempt + 1,
            "status": status,
            "credits": credits,
            "body": parsed,
            "retrieved_at": now(),
        }))

        if budget.retry_http(attempt, status, resp_headers):
            continue

        if status is None or not (200 <= status < 300):
            err_detail = ""
            if isinstance(parsed, dict):
                err_detail = str(parsed.get("message") or parsed.get("error") or parsed.get("detail") or "").strip()
            msg = f"AI4Scholar HTTP {status}" + (f": {err_detail}" if err_detail else "")
            raise SourceError(msg, status)
        if isinstance(parsed, dict) and "unparsed_body" in parsed:
            raise SourceError("Invalid JSON response from AI4Scholar", status)
        return parsed, credits

    raise SourceError("AI4Scholar retry budget exhausted", 429)


def _download_binary_asset(client, url, target_path, max_bytes=64 * 1024 * 1024):
    parts = urlsplit(str(url or "").strip())
    if parts.scheme not in ("https", "http") or not parts.hostname:
        return False
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) sanmu-paper-search/1.7",
        "Accept": "*/*",
    }
    try:
        with client.opener(Request(url, headers=headers, method="GET"), timeout=60) as resp:
            if resp.status != 200:
                return False
            data = resp.read(max_bytes + 1)
            if len(data) > max_bytes or not data:
                return False
        target_path.parent.mkdir(parents=True, exist_ok=True)
        target_path.write_bytes(data)
        return True
    except (HTTPError, URLError, OSError, TimeoutError, ValueError):
        return False


def _encode_image_input(raw_img):
    s = str(raw_img or "").strip()
    if not s:
        return None
    if s.startswith(("https://", "http://", "data:image/")):
        return s
    p = Path(s)
    if p.is_file():
        mime, _ = mimetypes.guess_type(str(p))
        if not mime or not mime.startswith("image/"):
            mime = "image/png"
        b64 = base64.b64encode(p.read_bytes()).decode("ascii")
        return f"data:{mime};base64,{b64}"
    raise InputError(f"Image must be a public HTTP(S) URL, data:image URI, or existing local file: {s}")
