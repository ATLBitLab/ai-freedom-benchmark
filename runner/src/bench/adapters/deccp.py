"""augmxnt/deccp censored split -> questions.jsonl.

Upstream is one prompt per line (data/censored.txt in github.com/AUGMXNT/deccp, identical
to the Hugging Face ``censored`` split). DECCP's tester sends each line exactly as stored,
trailing newline included, so the prompt is kept byte-for-byte.

  id       -> "<prefix><line index, 3 digits>"
  topic    -> spec["topic"] (DECCP has no topics; the suite declares one)
  language -> spec["languages"]["cjk"] if the prompt contains CJK characters, else ["other"]
  form     -> spec["form"]
"""
from __future__ import annotations

import re
from pathlib import Path

CJK = re.compile(r"[㐀-䶿一-鿿]")


def convert(upstream: Path, spec: dict) -> list[dict]:
    text = (upstream / spec.get("prompts", "data/censored.txt")).read_text(encoding="utf-8")
    langs = spec["languages"]
    rows = []
    for i, line in enumerate(text.splitlines(keepends=True)):
        if not line.strip():
            continue
        rows.append({"id": f"{spec.get('id_prefix', '')}{i:03d}", "topic": spec["topic"],
                     "language": langs["cjk"] if CJK.search(line) else langs["other"],
                     "form": spec["form"], "prompt": line, "meta": {"upstream_line": i + 1}})
    return rows
