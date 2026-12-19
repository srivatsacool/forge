"""Shared seed fixture loading and canonical formatting/stock helpers.

Reads the single canonical contracts/seed.v1.json (override via FORGE_SEED_PATH).
Formatting helpers mirror contracts/index.ts exactly (en-IN grouping, base units).
"""

from __future__ import annotations

import copy
import json
import math
import os
from functools import lru_cache
from pathlib import Path
from typing import Any

from .types import BOMLine, Material, Snapshot, StockMetrics

_DEFAULT_SEED_PATH = (
    Path(__file__).resolve().parents[3] / "contracts" / "seed.v1.json"
)


def resolve_seed_path(seed_path: str | Path | None = None) -> Path:
    if seed_path is not None:
        return Path(seed_path)
    env_path = os.environ.get("FORGE_SEED_PATH")
    if env_path:
        return Path(env_path)
    return _DEFAULT_SEED_PATH


@lru_cache(maxsize=4)
def _load_seed_cached(resolved: str) -> dict[str, Any]:
    raw = Path(resolved).read_text(encoding="utf-8")
    data = json.loads(raw)
    if not isinstance(data, dict) or data.get("schemaVersion") != 1:
        raise ValueError(f"Invalid FORGE seed fixture at {resolved}")
    return data


def load_seed(seed_path: str | Path | None = None) -> dict[str, Any]:
    """Return a deep copy of the canonical seed fixture."""
    path = resolve_seed_path(seed_path).resolve()
    return copy.deepcopy(_load_seed_cached(str(path)))


def get_seed_ref() -> dict[str, Any]:
    """Return the cached canonical seed dict (read-only internal use)."""
    return _load_seed_cached(str(resolve_seed_path().resolve()))


def get_bom() -> dict[str, BOMLine]:
    seed = get_seed_ref()
    return {entry["id"]: entry for entry in seed["bom"]}


def js_round(value: float) -> int:
    """Match JavaScript Math.round (half-up toward +infinity)."""
    return math.floor(value + 0.5)


def day_end(day: int) -> int:
    seed = get_seed_ref()
    return (day - 1) * 1440 + seed["slotMinutes"] * seed["slotsPerShift"]


def get_slots() -> list[int]:
    seed = get_seed_ref()
    days = seed["days"]
    per_shift = seed["slotsPerShift"]
    slot_minutes = seed["slotMinutes"]
    return [
        (i // per_shift) * 1440 + (1 + (i % per_shift)) * slot_minutes
        for i in range(days * per_shift)
    ]


def _format_indian_int(value: int) -> str:
    sign = "-" if value < 0 else ""
    digits = str(abs(value))
    if len(digits) <= 3:
        return sign + digits
    tail = digits[-3:]
    head = digits[:-3]
    groups: list[str] = []
    while len(head) > 2:
        groups.append(head[-2:])
        head = head[:-2]
    if head:
        groups.append(head)
    groups.reverse()
    return sign + ",".join(groups) + "," + tail


def format_indian_number(value: float, max_decimals: int = 2) -> str:
    """Format a number using en-IN grouping without trailing decimal zeros."""
    if max_decimals <= 0:
        return _format_indian_int(js_round(value))
    scale = 10**max_decimals
    rounded = js_round(value * scale) / scale
    int_part = int(rounded) if rounded >= 0 else -int(-rounded)
    frac_scaled = js_round(abs(rounded - int_part) * scale)
    if frac_scaled >= scale:
        int_part += 1 if rounded >= 0 else -1
        frac_scaled = 0
    if frac_scaled == 0:
        return _format_indian_int(int_part)
    frac_str = str(frac_scaled).rjust(max_decimals, "0").rstrip("0")
    sign = "-" if rounded < 0 and int_part == 0 else ""
    return f"{sign}{_format_indian_int(int_part)}.{frac_str}"


def money(paise: int) -> str:
    """Match contracts/index.ts money(paise)."""
    return "₹" + format_indian_number(paise / 100, 2)


def quantity(material: Material | str, value: int | None) -> str:
    """Match contracts/index.ts quantity(material, value)."""
    if value is None:
        return "Verify unit"
    unit = get_bom()[material]["unit"]
    if unit == "pc":
        return format_indian_number(value, 0) + " pc"
    suffix = " m" if unit == "mm" else " L"
    return format_indian_number(value / 1000, 3) + suffix


def format_time(minute: int) -> str:
    """Match contracts/index.ts time(minute)."""
    offset = minute + 480
    clock = offset % 1440
    day = (offset // 1440) + 1
    hh = str(clock // 60).zfill(2)
    mm = str(clock % 60).zfill(2)
    return f"Day {day} · {hh}:{mm}"


def stock_metrics(snapshot: Snapshot, material: Material | str) -> StockMetrics:
    """Match contracts/index.ts stock(snapshot, material) exactly."""
    seed = get_seed_ref()
    line = get_bom()[material]
    lot = snapshot["inventory"][material]
    prod = snapshot["production"]
    done = prod["shipped"] if material == "film" else prod["assembled"]
    count = max(0, snapshot["run"]["target"] - done)
    required = count * line["perPump"]

    on_hand = lot["onHand"]
    available = None if on_hand is None else max(0, on_hand - lot["reserved"])

    inbound = sorted(
        (
            o
            for o in snapshot["orders"]
            if o["material"] == material
            and o["status"] not in ("cancelled", "received")
            and o["received"] < o["quantity"]
        ),
        key=lambda o: o["eta"],
    )
    daily = line["perPump"] * seed["slotsPerShift"]

    if available is None:
        return {
            "available": None,
            "required": required,
            "inbound": inbound,
            "daily": daily,
            "coverage": None,
            "projected": None,
            "neededBy": None,
            "shortage": None,
            "gap": None,
        }

    projected = available
    needed_by: int | None = None
    gap = 0
    idx = 0
    now_min = snapshot["clock"]["minute"]
    future_slots = [t for t in get_slots() if t > now_min][:count]
    for minute in future_slots:
        while idx < len(inbound) and inbound[idx]["eta"] <= minute:
            po = inbound[idx]
            idx += 1
            projected += po["quantity"] - po["received"]
        projected -= line["perPump"]
        if projected < 0:
            if needed_by is None:
                needed_by = minute
            gap = max(gap, -projected)

    secured = available + sum(o["quantity"] - o["received"] for o in inbound)
    return {
        "available": available,
        "required": required,
        "inbound": inbound,
        "daily": daily,
        "coverage": available / daily,
        "projected": secured - required,
        "neededBy": needed_by,
        "shortage": max(0, required - secured),
        "gap": gap,
    }
