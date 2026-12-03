"""Model registry lookup (``models/<canonical-id>.yaml``).

``--model X`` matches the canonical ``id``, the file stem, or any alias (``aliases`` is a
mapping of alias kind -> list, e.g. ``openrouter``, ``huggingface``, ``ollama``, ``names``),
case-insensitively.

The API model id sent to an endpoint is X itself when X is one of ``aliases.<via>``,
otherwise the first entry of ``aliases.<via>``. Provider pinning for OpenRouter comes from
the ``--provider`` flag, else ``providers.<via>`` in the registry entry.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import yaml


class ModelError(ValueError):
    pass


@dataclass
class ResolvedModel:
    canonical_id: str
    api_model: str
    via: str
    provider_order: list[str] = field(default_factory=list)
    registry_file: str | None = None


def _aliases(entry: dict) -> list[str]:
    a = entry.get("aliases") or []
    if isinstance(a, dict):
        out = []
        for v in a.values():
            out.extend(v if isinstance(v, list) else [v])
        return [str(x) for x in out if x]
    return [str(x) for x in a]


def load_registry(root: Path) -> list[tuple[Path, dict]]:
    out = []
    for f in sorted((root / "models").glob("*.y*ml")):
        data = yaml.safe_load(f.read_text()) or {}
        data.setdefault("id", f.stem)
        out.append((f, data))
    return out


def resolve(root: Path, name: str, via: str, provider: list[str] | None = None,
            allow_unregistered: bool = False) -> ResolvedModel:
    key = name.lower()
    match = None
    for f, entry in load_registry(root):
        names = {str(entry["id"]).lower(), f.stem.lower(), *(a.lower() for a in _aliases(entry))}
        if key in names:
            if match is not None:
                raise ModelError(f"{name!r} matches both {match[0].name} and {f.name}")
            match = (f, entry)
    if match is None:
        if not allow_unregistered:
            raise ModelError(f"{name!r} is not in models/; add it to the registry "
                             "or pass --allow-unregistered to use it as a raw API id")
        return ResolvedModel(canonical_id=name, api_model=name, via=via, provider_order=list(provider or []))

    f, entry = match
    aliases = entry.get("aliases") if isinstance(entry.get("aliases"), dict) else {}
    via_aliases = [str(a) for a in (aliases.get(via) or [])]
    if name in via_aliases:
        api_model = name
    elif via_aliases:
        api_model = via_aliases[0]
    else:
        raise ModelError(f"{f.name} has no aliases.{via} entry, so there is no API model id for {via}")
    pinned = (entry.get("providers") or {}).get(via) or []
    order = list(provider) if provider else ([pinned] if isinstance(pinned, str) else list(pinned))
    return ResolvedModel(canonical_id=str(entry["id"]), api_model=str(api_model), via=via,
                         provider_order=order, registry_file=str(f.relative_to(root)))
