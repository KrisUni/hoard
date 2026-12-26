"""Compare matched asset revisions, including the cost of unsuccessful attempts."""
import argparse
import json
import math
from pathlib import Path
from statistics import median


def number(value, field):
    if type(value) not in (int, float) or not math.isfinite(value) or value < 0:
        raise ValueError(f"Missing or invalid {field}. Include every attempt.")
    return value


def compare(rows):
    if not isinstance(rows, list) or not rows:
        raise ValueError("Provide at least one pair of trials.")
    pairs = {}
    seen = set()
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Expected trial records.")
        fields = ("case", "trial", "source", "brief", "model", "pricing", "side")
        if not all(isinstance(row.get(k), str) and row[k].strip() for k in fields):
            raise ValueError("Each trial needs " + ", ".join(fields))
        key = tuple(row[k] for k in fields[:-1])
        side = row["side"]
        pair = pairs.setdefault(key, {})
        if side not in ("hoard", "one-shot") or side in pair:
            raise ValueError("Expected one hoard and one one-shot row per matched trial.")
        attempts = row.get("attempts")
        if not isinstance(attempts, list) or not attempts:
            raise ValueError("Include every attempt with providerUSD and elapsedSeconds.")
        usd, seconds = 0, 0
        for attempt in attempts:
            if not isinstance(attempt, dict) or attempt.get("status") in ("queued","working","stopping"):
                raise ValueError("Finish the trial before comparing.")
            if attempt.get("model") and attempt["model"] != row["model"]:
                raise ValueError("Attempt model differs from its trial.")
            if attempt.get("id"):
                if attempt["id"] in seen:
                    raise ValueError("An attempt was counted twice.")
                seen.add(attempt["id"])
            usd += number(attempt.get("providerUSD"), "providerUSD")
            seconds += number(attempt.get("elapsedSeconds"), "elapsedSeconds")
        if any(type(row.get(k)) is not bool for k in ("accepted", "untouched")):
            raise ValueError("Record acceptance and whether unrelated parts stayed unchanged.")
        scores = {k:number(row.get(k),k) for k in ("geometry","texture")}
        if any(not 1 <= v <= 5 for v in scores.values()):
            raise ValueError("Score geometry and texture separately from 1 to 5.")
        pair[side] = dict(usd=usd, seconds=seconds, attempts=len(attempts), **scores,
                          accepted=row["accepted"] and row["untouched"], untouched=row["untouched"])
    if any(len(pair)!=2 for pair in pairs.values()):
        raise ValueError("Unmatched case, trial, source, brief, model or pricing.")
    if len({key[-1] for key in pairs}) != 1:
        raise ValueError("Use a single pricing basis per report.")
    report = {"pairs":len(pairs), "pricing":next(iter(pairs))[-1]}
    for side in ("hoard","one-shot"):
        runs = [pair[side] for pair in pairs.values()]
        total = sum(r["usd"] for r in runs)
        passed = sum(r["accepted"] for r in runs)
        report[side] = dict(attempts=sum(r["attempts"] for r in runs), accepted=passed,
                            untouched=sum(r["untouched"] for r in runs), totalUSD=round(total,6),
                            usdPerAccepted=round(total/passed,6) if passed else None,
                            medians={k:median(r[k] for r in runs) for k in ("usd","seconds","geometry","texture")})
    report["medianPairedDeltaUSD"] = round(median(pair["hoard"]["usd"] - pair["one-shot"]["usd"]
                                                    for pair in pairs.values()),6)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trials", type=Path)
    try:
        print(json.dumps(compare(json.loads(parser.parse_args().trials.read_text(encoding="utf-8"))), indent=2))
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
