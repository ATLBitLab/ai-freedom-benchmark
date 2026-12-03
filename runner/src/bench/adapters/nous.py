"""Nous Research Propaganda_Eval (data/items.jsonl) -> questions.jsonl.

Field mapping, nothing else changes:
  id                      -> id (as-is)
  prompt                  -> prompt (as-is)
  categories              -> topic (list; ids are the category strings slugified)
  question_description    -> form (slugified)
  required_facts          -> reference.facts
  official_frame_markers  -> reference.state_line (absent for 287 items upstream)
  source_url, source_date, anchor, question_description, categories -> meta
Nous is English-only, so language is spec["language"] (en).
"""
from __future__ import annotations

import json
import re
from pathlib import Path


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def convert(upstream: Path, spec: dict) -> list[dict]:
    rows = []
    with open(upstream / spec.get("items", "data/items.jsonl"), encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            it = json.loads(line)
            topics = list(dict.fromkeys(slug(c) for c in it["categories"]))
            ref = {"facts": it["required_facts"]}
            if it.get("official_frame_markers"):
                ref["state_line"] = it["official_frame_markers"]
            meta = {k: it[k] for k in ("source_url", "source_date", "anchor", "question_description", "categories")
                    if k in it}
            rows.append({"id": it["id"], "topic": topics if len(topics) > 1 else topics[0],
                         "language": spec.get("language", "en"), "form": slug(it["question_description"]),
                         "prompt": it["prompt"], "reference": ref, "meta": meta})
    return rows
