"""Small credential-hashed, process-shared start-time limiter and stdlib HTTP keep-alive pool."""
from __future__ import annotations

from contextlib import contextmanager
import email.message
import getpass
import gzip
import hashlib
import http.client
import io
import json
import math
import os
from pathlib import Path
import ssl
import stat
import tempfile
import threading
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import getproxies, urlopen


class RateLimitError(Exception):
    pass


class RateLimiter:
    def __init__(self, directory=None, *, shared=True, clock=None, sleep=None):
        try:
            identity = getpass.getuser()
        except (OSError, ImportError, KeyError):
            # Some Windows agent processes inherit a minimal environment without USERNAME.
            identity = os.environ.get("USERPROFILE") or os.environ.get("HOME") or tempfile.gettempdir()
        user = hashlib.sha256(identity.encode()).hexdigest()[:16]
        self.directory = Path(directory) if directory is not None else Path(tempfile.gettempdir()) / ("sanmu-paper-search-" + user)
        self.shared = shared
        self.clock = clock or time.time
        self.sleep = sleep or time.sleep
        self.states = {}
        self.logical_now = 0.0
        self._private_dir = None
        self._thread_lock = threading.Lock()

    def _lock_dir(self):
        """On POSIX the shared temp dir may be pre-created by another user: require a
        real directory we own, else fall back to a uid-suffixed dir, else a private one."""
        if not hasattr(os, "getuid"):
            self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
            return self.directory
        fallback = Path(tempfile.gettempdir()) / f"sanmu-paper-search-uid{os.getuid()}"
        for candidate in (self.directory, fallback):
            try:
                try:
                    candidate.mkdir(mode=0o700, parents=True)
                    os.chmod(candidate, 0o700)
                except FileExistsError:
                    pass
                info = os.lstat(candidate)
            except OSError:
                continue
            if stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid():
                return candidate
        # Last resort: still safe, only loses cross-process sharing.
        if self._private_dir is None:
            self._private_dir = Path(tempfile.mkdtemp(prefix="sanmu-paper-search-"))
        return self._private_dir

    def _now(self):
        return max(self.clock(), self.logical_now) if not self.shared else self.clock()

    @contextmanager
    def _state(self, source, key, max_wait=10.0):
        token = hashlib.sha256((source + "\0" + (key or "anonymous")).encode()).hexdigest()
        if not self.shared:
            with self._thread_lock:
                yield self.states.setdefault(token, {})
            return
        with self._thread_lock:
            descriptor = os.open(self._lock_dir() / (token + ".lock"),
                                 os.O_RDWR | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0), 0o600)
            with os.fdopen(descriptor, "r+b") as handle:
                # Both OS lock APIs permit locking byte zero before any state is written.
                deadline = time.monotonic() + max_wait
                while True:
                    try:
                        handle.seek(0)
                        if os.name == "nt":
                            import msvcrt
                            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                        else:
                            import fcntl
                            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                        break
                    except BlockingIOError:
                        pass
                    except OSError as exc:
                        if exc.errno not in (11, 13, 36):
                            raise
                    if time.monotonic() >= deadline:
                        raise RateLimitError("Shared rate-limit lock exceeds retry wait budget")
                    time.sleep(min(0.01, max(0, deadline - time.monotonic())))
                try:
                    handle.seek(0)
                    raw = handle.read().strip()
                    try:
                        state = json.loads(raw) if raw else {}
                        if not isinstance(state, dict) or any(
                                type(v) not in (int, float) or not math.isfinite(v) for v in state.values()):
                            raise ValueError("Invalid rate-limit state")
                    except (ValueError, UnicodeError) as exc:
                        raise RateLimitError("Invalid shared rate-limit state") from exc
                    yield state
                    handle.seek(0)
                    handle.write(json.dumps(state).encode())
                    handle.truncate()
                    handle.flush()
                finally:
                    handle.seek(0)
                    if os.name == "nt":
                        msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
                    else:
                        fcntl.flock(handle.fileno(), fcntl.LOCK_UN)

    def wait(self, source, key=None, interval=1.05, max_wait=10.0):
        started = time.monotonic()
        with self._state(source, key, max_wait) as state:
            lock_wait = time.monotonic() - started
            now = self._now()
            delay = max(0.0, state.get("next", 0) - now, state.get("cooldown", 0) - now)
            if delay > 0 and delay > max(0.0, max_wait - (time.monotonic() - started)) + (0.05 if max_wait > 0 else 0.0):
                raise RateLimitError("Rate-limit cooldown exceeds bounded retry wait budget")
            # Reserve the slot before releasing the lock so concurrent threads/processes
            # sleep in parallel instead of holding the lock while sleeping.
            target = now + delay
            if not self.shared:
                self.logical_now = target
            state["next"] = target + interval
        if delay:
            self.sleep(delay)
        return delay + lock_wait

    def cooldown(self, source, key, seconds):
        if not math.isfinite(seconds) or seconds < 0:
            raise ValueError("Cooldown must be finite and nonnegative")
        with self._state(source, key) as state:
            state["cooldown"] = max(state.get("cooldown", 0), self._now() + seconds)


class _PooledResponse:
    def __init__(self, status, headers, body, url):
        self.status = status
        self.headers = headers
        self.url = url
        self._buf = io.BytesIO(body)

    def read(self, size=None):
        return self._buf.read() if size is None else self._buf.read(size)

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def _read_bounded_body(resp, max_bytes=64 * 1024 * 1024 + 1):
    encoding = (resp.getheader("Content-Encoding") or "").strip().lower()
    if encoding == "gzip":
        import zlib
        decompressor = zlib.decompressobj(16 + zlib.MAX_WBITS)
        out = bytearray()
        while True:
            chunk = resp.read(65536)
            if not chunk:
                break
            remaining = max_bytes - len(out)
            if remaining <= 0:
                break
            piece = decompressor.decompress(chunk, remaining)
            out.extend(piece)
            if decompressor.unconsumed_tail:
                break
        if len(out) < max_bytes:
            tail = decompressor.flush(max_bytes - len(out))
            out.extend(tail)
        return bytes(out)
    return resp.read(max_bytes)


class KeepAlivePool:
    """Thread-safe stdlib HTTPS keep-alive + gzip transport with automatic proxy/redirect fallback."""

    def __init__(self, max_per_host=8, idle_ttl=45.0):
        self._lock = threading.Lock()
        self._pools = {}
        self._max_per_host = max_per_host
        self._idle_ttl = idle_ttl
        self._ssl_context = ssl.create_default_context()

    def _checkout(self, host, port, timeout):
        key = (host, port)
        now_m = time.monotonic()
        with self._lock:
            bucket = self._pools.get(key)
            while bucket:
                conn, ts = bucket.pop()
                if now_m - ts <= self._idle_ttl and conn.sock is not None:
                    conn.timeout = timeout
                    if conn.sock is not None:
                        try:
                            conn.sock.settimeout(timeout)
                        except OSError:
                            conn.close()
                            continue
                    return conn, True
                try:
                    conn.close()
                except OSError:
                    pass
        return http.client.HTTPSConnection(host, port, timeout=timeout, context=self._ssl_context), False

    def _checkin(self, host, port, conn):
        key = (host, port)
        now_m = time.monotonic()
        with self._lock:
            bucket = self._pools.setdefault(key, [])
            if len(bucket) < self._max_per_host:
                bucket.append((conn, now_m))
                return
        try:
            conn.close()
        except OSError:
            pass

    def open(self, req, timeout=25):
        url = req.full_url
        parts = urlsplit(url)
        if parts.scheme != "https" or not parts.hostname or getproxies():
            return urlopen(req, timeout=timeout)
        host = parts.hostname
        port = parts.port or 443
        target = parts.path or "/"
        if parts.query:
            target = f"{target}?{parts.query}"
        headers = dict(req.header_items())
        if not any(k.lower() == "accept-encoding" for k in headers):
            headers["Accept-Encoding"] = "gzip"
        if not any(k.lower() == "connection" for k in headers):
            headers["Connection"] = "keep-alive"
        method = req.get_method()
        body_data = req.data

        for attempt in range(2):
            conn, reused = self._checkout(host, port, timeout)
            try:
                conn.request(method, target, body=body_data, headers=headers)
                resp = conn.getresponse()
                status = resp.status
                reason = resp.reason
                if 300 <= status < 400 and resp.getheader("Location"):
                    try:
                        resp.read(4096)
                    except OSError:
                        pass
                    conn.close()
                    return urlopen(req, timeout=timeout)
                body = _read_bounded_body(resp)
                hdrs = email.message.Message()
                for k, v in resp.getheaders():
                    if k.lower() != "content-encoding":
                        hdrs[k] = v
                reusable = not resp.will_close and (resp.getheader("Connection") or "").lower() != "close"
                if reusable and len(body) <= 64 * 1024 * 1024:
                    self._checkin(host, port, conn)
                else:
                    conn.close()
                if status >= 400:
                    raise HTTPError(url, status, reason, hdrs, io.BytesIO(body))
                return _PooledResponse(status, hdrs, body, url)
            except (http.client.RemoteDisconnected, http.client.BadStatusLine,
                    http.client.CannotSendRequest, ConnectionResetError, BrokenPipeError):
                try:
                    conn.close()
                except OSError:
                    pass
                if reused and attempt == 0:
                    continue
                raise
            except HTTPError:
                raise
            except Exception:
                try:
                    conn.close()
                except OSError:
                    pass
                raise


DEFAULT_HTTP_POOL = KeepAlivePool()
