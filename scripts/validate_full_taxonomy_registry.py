#!/usr/bin/env python3
import argparse
import gzip
import hashlib
import json
from collections import Counter
from pathlib import Path


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def stream(path):
    with gzip.open(path, "rt", encoding="utf-8") as handle:
        for line in handle:
            if line.strip():
                yield json.loads(line)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("package", type=Path)
    args = parser.parse_args()
    package = args.package.resolve()
    manifest = json.loads((package / "manifest.json").read_text())
    errors = []
    actual_counts = Counter()
    required_keys = {
        "concept": ["id", "circumscription", "provenance"],
        "usage": ["id", "sourceReleaseId", "sourceRecordId", "scientificName", "provenance"],
        "placement": ["id", "subjectId", "subjectType", "rank", "displayName", "sourceNameUsageId"],
    }
    for component in manifest["components"]:
        path = package / component["path"]
        if not path.exists():
            errors.append(f"missing component {component['path']}")
            continue
        if path.stat().st_size != component["sizeBytes"]:
            errors.append(f"size mismatch {component['path']}")
        if sha256(path) != component["sha256"]:
            errors.append(f"hash mismatch {component['path']}")
        kind = component["id"]
        count = 0
        for record in stream(path):
            count += 1
            required = (
                required_keys["concept"] if kind == "concepts"
                else required_keys["usage"] if kind in {"name_usages", "external_ids"}
                else required_keys["placement"] if kind == "placements"
                else []
            )
            if any(key not in record for key in required):
                errors.append(f"missing required field in {kind} record {count}")
                break
        actual_counts[kind] = count
        if component["recordCount"] != count:
            errors.append(
                f"record count mismatch {component['id']}: {component['recordCount']} != {count}"
            )

    print(json.dumps({
        "valid": not errors,
        "errors": errors,
        "actualCounts": dict(actual_counts),
        "sourceSnapshots": sorted(manifest["sourceSnapshotManifests"]),
    }, indent=2))
    raise SystemExit(1 if errors else 0)


if __name__ == "__main__":
    main()
