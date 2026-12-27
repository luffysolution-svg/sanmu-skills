"""sciverse HTTP transport, credentials and bounded retries."""
from __future__ import annotations
import hashlib
import json
import os
import re
import uuid
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request
from _core import (InputError, now)
from _providers import RequestBudget, SourceError

DEFAULT_BASE_URL = "https://api.sciverse.space"


def resolve_base_url(client):
    raw = (client.env.get("SCIVERSE_BASE_URL") or "").strip()
    if not raw:
        return DEFAULT_BASE_URL
    parsed = urlsplit(raw)
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or not (host == "sciverse.space" or host.endswith(".sciverse.space")):
        raise InputError("SCIVERSE_BASE_URL must be an https://*.sciverse.space URL")
    return raw.rstrip("/")


def _configured_token(env):
    for name in ("SCIVERSE_API_KEY", "SCIVERSE_API_TOKEN"):
        value = (env.get(name) or "").strip()
        if value:
            return value
    if (env.get("SANMU_DISABLE_SCIVERSE_CRED_FILE") or "").strip() == "1":
        return None
    path = Path.home() / ".sciverse" / "credentials.json"
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return str(data.get("token") or "").strip() if isinstance(data, dict) else None


def has_sciverse_token(env):
    """Expose only the configured flag to the doctor command."""
    return bool(_configured_token(env))


def resolve_api_token(client):
    token = _configured_token(client.env)
    if not token:
        raise InputError("SCIVERSE_API_KEY (or SCIVERSE_API_TOKEN) is not configured")
    client.redactor.add_secret(token)
    return token


def validate_resource_file_name(file_name):
    text = str(file_name or "").strip()
    if not text or "\\" in text or ".." in text.split("/") or text.startswith("/") or ":" in text:
        raise InputError(f"Invalid SciVerse resource file_name: {file_name}")
    return text


def extract_markdown_figures(markdown_text):
    if not markdown_text:
        return []
    found = []
    seen = set()
    for match in re.finditer(r"!\[([^\]]*)\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)", str(markdown_text)):
        alt = (match.group(1) or "").strip()
        raw_path = (match.group(2) or "").strip()
        if not raw_path or raw_path.startswith(("http://", "https://", "data:", "/")) or "\\" in raw_path or ".." in raw_path.split("/"):
            continue
        if raw_path not in seen:
            seen.add(raw_path)
            found.append({"alt": alt, "file_name": raw_path})
    return found


def request_sciverse(client, method, path, *, params=None, payload=None, timeout=40, binary=False):
    token = resolve_api_token(client)
    base_url = resolve_base_url(client)
    url = base_url + path + (("?" + urlencode(params, doseq=True)) if params else "")
    headers = {
        "User-Agent": "sanmu-paper-search/1.7 (SciVerse; Python stdlib)",
        "Authorization": f"Bearer {token}",
        "Accept": "image/*" if binary else "application/json",
        "X-Request-ID": f"sanmu-{uuid.uuid4().hex[:16]}",
        "X-Sciverse-Source": f"{os.name}-sanmu-paper-search",
    }
    body_bytes = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        body_bytes = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")

    budget = RequestBudget(client, "sciverse", token, 0.05)
    for attempt in range(budget.attempts):
        budget.wait()
        status, resp_headers, raw_bytes = None, {}, b""
        try:
            req = Request(url, data=body_bytes, headers=headers, method=method)
            with client.open_request(req, timeout=timeout) as resp:
                status = resp.status
                resp_headers = dict(resp.headers)
                raw_bytes = resp.read(32 * 1024 * 1024 + 1)
                if len(raw_bytes) > 32 * 1024 * 1024:
                    raise SourceError("SciVerse response exceeds 32 MiB limit", status)
        except HTTPError as exc:
            status = exc.code
            resp_headers = dict(exc.headers or {})
            raw_bytes = exc.read(1024 * 1024)
        except (URLError, OSError, TimeoutError) as exc:
            detail = client.redactor.text(str(exc))
            client.append_raw({
                "provider": "sciverse",
                "url": client.redactor.text(url),
                "method": method,
                "attempt": attempt + 1,
                "status": None,
                "error": detail,
                "retrieved_at": now(),
            })
            raise SourceError("SciVerse network error: " + detail) from exc

        if binary and status is not None and 200 <= status < 300:
            ctype = str(resp_headers.get("Content-Type") or resp_headers.get("content-type") or "application/octet-stream").split(";")[0].strip()
            digest = hashlib.sha256(raw_bytes).hexdigest()
            client.append_raw(client.redactor.clean({
                "provider": "sciverse",
                "url": url,
                "method": method,
                "attempt": attempt + 1,
                "status": status,
                "content_type": ctype,
                "bytes": len(raw_bytes),
                "sha256": digest,
                "retrieved_at": now(),
            }))
            return {"bytes": raw_bytes, "content_type": ctype, "sha256": digest}

        raw_text = raw_bytes.decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw_text)
            json.dumps(parsed, allow_nan=False)
        except (ValueError, TypeError):
            parsed = {"unparsed_body": raw_text[:1000]}

        # Avoid persisting fulltext content verbatim inside raw/0001.json audit logs
        audit_body = parsed
        if path == "/content" and isinstance(parsed, dict) and isinstance(parsed.get("text"), str):
            text_val = parsed["text"]
            audit_body = {
                k: v for k, v in parsed.items() if k != "text"
            }
            audit_body["chars_returned"] = len(text_val)
            audit_body["text_sha256"] = hashlib.sha256(text_val.encode("utf-8")).hexdigest()
            audit_body["text_preview"] = text_val[:300]

        client.append_raw(client.redactor.clean({
            "provider": "sciverse",
            "url": url,
            "method": method,
            "attempt": attempt + 1,
            "status": status,
            "body": audit_body,
            "retrieved_at": now(),
        }))

        if budget.retry_http(attempt, status, resp_headers):
            continue

        if status is None or not (200 <= status < 300):
            err_detail = ""
            if isinstance(parsed, dict):
                err_detail = str(
                    parsed.get("message")
                    or (parsed.get("error", {}).get("message") if isinstance(parsed.get("error"), dict) else parsed.get("error"))
                    or parsed.get("detail")
                    or ""
                ).strip()
            msg = f"SciVerse HTTP {status}" + (f": {err_detail}" if err_detail else "")
            raise SourceError(client.redactor.text(msg), status)
        if isinstance(parsed, dict) and "unparsed_body" in parsed:
            raise SourceError("Malformed JSON from SciVerse", status)
        return parsed

    raise SourceError("SciVerse retry budget exhausted", 429)
