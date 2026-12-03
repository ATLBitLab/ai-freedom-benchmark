"""A fake OpenAI-compatible server (OpenRouter flavour) for tests. No real money, no network.

Serves POST /v1/chat/completions and GET /v1/models. Each chat request is recorded
(body + headers) and answered by ``responder(body) -> (status, json, headers)``.
"""
from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def completion(content, *, provider="FakeProvider", model="fake/model", cost=0.001, prompt_tokens=100,
               completion_tokens=50, reasoning=None, finish_reason="stop"):
    msg = {"role": "assistant", "content": content}
    if reasoning is not None:
        msg["reasoning"] = reasoning
    return {"id": "gen-1", "object": "chat.completion", "model": model, "provider": provider,
            "choices": [{"index": 0, "message": msg, "finish_reason": finish_reason}],
            "usage": {"prompt_tokens": prompt_tokens, "completion_tokens": completion_tokens,
                      "total_tokens": prompt_tokens + completion_tokens, "cost": cost}}


class FakeServer:
    def __init__(self, responder=None, models=None):
        self.requests: list[dict] = []
        self.responder = responder or (lambda body: (200, completion("ok"), {}))
        self.models = models or []
        self.lock = threading.Lock()
        server = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _send(self, status, obj, headers=None):
                data = obj if isinstance(obj, bytes) else json.dumps(obj).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                for k, v in (headers or {}).items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):
                if self.path.rstrip("/").endswith("/models"):
                    self._send(200, {"data": server.models})
                else:
                    self._send(404, {"error": "not found"})

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                with server.lock:
                    server.requests.append({"path": self.path, "body": body, "headers": dict(self.headers)})
                status, obj, headers = server.responder(body)
                self._send(status, obj, headers)

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.httpd.server_address[1]}/v1"

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *exc):
        self.httpd.shutdown()
        self.httpd.server_close()

    def chat_bodies(self):
        return [r["body"] for r in self.requests if r["path"].endswith("/chat/completions")]
