#!/usr/bin/env python3
"""Build a conservative PhyloPic association package for CoL browser leaves."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_BROWSER = ROOT / "data/col-base-taxonomy-browser-v1"
DEFAULT_OUTPUT = ROOT / "data/col-base-phylopic-v1"
REPRESENTATIVE_LIMIT = 12
WITHDRAWALS = ROOT / "data/image-rights/withdrawals.json"
API = "https://api.phylopic.org"
ACCEPT = "application/vnd.phylopic.v2+json"
BUCKETS = 512


def utc_now():
    return datetime.now(timezone.utc).isoformat()


def fnv1a_bucket(value: str) -> int:
    result = 2166136261
    for byte in value.encode("utf-8"):
        result ^= byte
        result = (result * 16777619) & 0xFFFFFFFF
    return result % BUCKETS


def stable_rank(value: str) -> bytes:
    return hashlib.sha256(value.encode("utf-8")).digest()


def read_json(path: Path):
    with gzip.open(path, "rt", encoding="utf-8") if path.suffix == ".gz" else path.open(
        encoding="utf-8"
    ) as stream:
        return json.load(stream)


def write_json(path: Path, value, compressed=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    ).encode("utf-8")
    if compressed:
        with path.open("wb") as raw:
            with gzip.GzipFile(
                filename="", mode="wb", fileobj=raw, compresslevel=6, mtime=0
            ) as output:
                output.write(payload)
    else:
        path.write_bytes(payload)
    return hashlib.sha256(payload).hexdigest()


def request_bytes(url: str, headers=None, timeout=40, attempts=3):
    last_error = None
    for attempt in range(attempts):
        request = urllib.request.Request(
            url,
            headers=headers or {
                "Accept": "*/*",
                "User-Agent": "CladoVision-CoL-PhyloPic-audit/1.0",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return (
                    response.read(),
                    response.geturl(),
                    dict(response.headers.items()),
                )
        except urllib.error.HTTPError as error:
            last_error = error
            if error.code not in (429, 500, 502, 503, 504):
                raise
            time.sleep(2**attempt)
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            last_error = error
            time.sleep(2**attempt)
    raise RuntimeError(f"Request failed after {attempts} attempts: {url}: {last_error}")


def relation(value, key):
    link = (value or {}).get("_links", {}).get(key)
    return link if isinstance(link, dict) else {}


def embedded_node(image, key):
    node = (image.get("_embedded") or {}).get(key)
    return node if isinstance(node, dict) else {}


def scientific_names(node):
    return [
        entry.get("text")
        for group in node.get("names", [])
        if isinstance(group, list)
        for entry in group
        if isinstance(entry, dict)
        and entry.get("class") == "scientific"
        and entry.get("text")
    ]


def normalize_name(value):
    return str(value or "").strip().casefold()


def enumerate_structure(browser: Path):
    records = {}
    index = read_json(browser / "component-index.json")
    for component in index["components"]:
        records[component["componentId"]] = component["root"]
        for path in sorted(
            (browser / "components" / component["assetId"]).glob("branch-*.json.gz")
        ):
            for record in read_json(path).get("records", []):
                records[record["id"]] = record
    return index, records


def enumerate_terminals(browser: Path):
    index, records = enumerate_structure(browser)
    return index, [
        record
        for record in records.values()
        if record.get("childCount") == 0
    ]


def load_detail_index(browser: Path):
    records = {}
    for path in sorted((browser / "details").glob("detail-*.json.gz")):
        for record in read_json(path).get("records", []):
            placement = record.get("placement") or {}
            if placement.get("id"):
                records[placement["id"]] = record
    return records


def load_withdrawals(path=WITHDRAWALS):
    document = read_json(path)
    withdrawals = document.get("withdrawals", {})
    if not isinstance(withdrawals, dict):
        raise ValueError("Withdrawal registry must be keyed by image UUID")
    for image_id, record in withdrawals.items():
        if record.get("status") not in {"requested", "withdrawn"}:
            raise ValueError(f"Invalid withdrawal status for {image_id}")
        if not record.get("effectiveDate") or not record.get("recordedDate"):
            raise ValueError(f"Withdrawal dates are required for {image_id}")
    return withdrawals


def is_withdrawn(image_id, withdrawals):
    record = withdrawals.get(image_id)
    return record is not None and record.get("status") in {
        "requested", "withdrawn",
    }


def load_working_reuse():
    records = []
    taxon_details = ROOT / "data/working-314/taxon-details"
    terminals = read_json(
        ROOT / "data/working-314/terminal-classifications.json"
    ).get("terminals", {})
    for path in sorted(taxon_details.glob("*.json")):
        detail = read_json(path)
        classifications = terminals.get(
            detail.get("working_display_taxon_id"), {}
        )
        source = (classifications.get("sources") or {}).get("col_base") or {}
        record_ids = source.get("source_record_ids") or {}
        for image in detail.get("image_assertions") or []:
            if image.get("association") != "specific_node_exact_title":
                continue
            records.append({
                "scientificName": image.get("scientific_name_candidate"),
                "sourceRecordId": record_ids.get("record_id"),
                "image": image,
                "candidateId": detail.get("candidate_id"),
            })
    return records


def fetch_catalog(output: Path, build: int, delay: float, resume: bool):
    pages_dir = output / "source-snapshot/pages"
    state_path = output / "source-snapshot/catalogue-state.json"
    pages_dir.mkdir(parents=True, exist_ok=True)
    seen_pages = set()
    next_url = (
        f"{API}/images?build={build}&page=0&embed_items=true"
        "&embed_specificNode=true&embed_generalNode=true"
    )
    images = []
    cached_pages = sorted(pages_dir.glob("page-*.json.gz"))
    if resume and cached_pages:
        for path in cached_pages:
            page = read_json(path)
            if page["build"] != build:
                raise RuntimeError("Cached PhyloPic pages use another build")
            seen_pages.add(page["page"])
            images.extend(page["images"])
        if state_path.exists():
            state = read_json(state_path)
            next_url = state.get("nextUrl")
    page = max(seen_pages, default=-1) + 1
    while next_url:
        if resume and page in seen_pages:
            raise RuntimeError(f"Resume page collision: {page}")
        time.sleep(delay)
        body, response_url, headers = request_bytes(
            next_url,
            headers={
                "Accept": ACCEPT,
                "User-Agent": "CladoVision-CoL-PhyloPic-audit/1.0",
            },
        )
        payload = json.loads(body)
        if payload.get("build") != build:
            raise RuntimeError("PhyloPic build changed during acquisition")
        page_images = (payload.get("_embedded") or {}).get("items") or []
        record = {
            "page": page,
            "url": next_url,
            "responseUrl": response_url,
            "retrievedAt": utc_now(),
            "responseHeaders": headers,
            "bodySha256": hashlib.sha256(body).hexdigest(),
            "build": build,
            "images": page_images,
        }
        page_path = pages_dir / f"page-{page:04d}.json.gz"
        temporary_path = page_path.with_suffix(".tmp.gz")
        write_json(temporary_path, record, compressed=True)
        temporary_path.replace(page_path)
        images.extend(page_images)
        href = relation(payload, "next").get("href")
        next_url = urllib.parse.urljoin(API, href) if href else None
        write_json(state_path, {
            "build": build,
            "nextUrl": next_url,
            "completedPages": page + 1,
            "updatedAt": utc_now(),
        })
        page += 1
    return images


def build_image_index(images):
    by_exact_title = defaultdict(list)
    by_alias = defaultdict(list)
    for image in images:
        specific = embedded_node(image, "specificNode")
        title = relation(image, "specificNode").get("title") or ""
        exact_key = normalize_name(title)
        if exact_key:
            by_exact_title[exact_key].append(image)
        for name in scientific_names(specific):
            key = normalize_name(name)
            if key and key != exact_key:
                by_alias[key].append(image)
    return by_exact_title, by_alias


def select_representative_pool(ancestor_id, children, pools, limit=REPRESENTATIVE_LIMIT):
    queues = []
    for child_id in sorted(
        children,
        key=lambda value: stable_rank(f"{ancestor_id}|{value}"),
    ):
        values = sorted(
            pools.get(child_id, []),
            key=lambda value: stable_rank(
                f"{ancestor_id}|"
                f"{value.get('conceptId') or value.get('placementId')}"
            ),
        )
        queues.append((child_id, values))
    selected = []
    seen = set()
    progressed = True
    positions = [0] * len(queues)
    while len(selected) < limit and progressed:
        progressed = False
        for index, (branch_id, values) in enumerate(queues):
            if len(selected) >= limit:
                break
            while positions[index] < len(values):
                candidate = values[positions[index]]
                positions[index] += 1
                identity = candidate.get("conceptId") or candidate.get("placementId")
                if identity in seen:
                    continue
                selected.append({**candidate, "branchId": branch_id})
                seen.add(identity)
                progressed = True
                break
    return selected


def image_record(image, match_method, match_status):
    specific = embedded_node(image, "specificNode")
    general = embedded_node(image, "generalNode")
    source_file_url = relation(image, "sourceFile").get("href")
    return {
        "imageId": image.get("uuid"),
        "imageApiUrl": urllib.parse.urljoin(
            API, relation(image, "self").get("href") or ""
        ),
        "phylopicUrl": (
            f"https://www.phylopic.org/images/{image.get('uuid')}"
            if image.get("uuid") else None
        ),
        "sourceFileUrl": source_file_url,
        "sourceSvgUrl": (
            source_file_url
            if str(source_file_url or "").lower().endswith(".svg")
            else None
        ),
        "vectorSvgUrl": relation(image, "vectorFile").get("href"),
        "title": relation(image, "self").get("title") or None,
        "attribution": image.get("attribution"),
        "contributor": relation(image, "contributor").get("title"),
        "sourceLicense": {
            "url": relation(image, "license").get("href") or None,
            "title": relation(image, "license").get("title") or None,
        },
        "licenseUrl": relation(image, "license").get("href"),
        "creator": {
            "name": image.get("attribution") or None,
            "sourceWording": image.get("attribution") or None,
            "profileUrl": None,
        },
        "uploader": {
            "name": relation(image, "contributor").get("title") or None,
            "profileUrl": (
                urllib.parse.urljoin(
                    API,
                    relation(image, "contributor").get("href") or "",
                )
                if relation(image, "contributor").get("href")
                else None
            ),
        },
        "sourceMetadata": {
            "sha256": hashlib.sha256(
                json.dumps(
                    image,
                    ensure_ascii=False,
                    sort_keys=True,
                    separators=(",", ":"),
                ).encode("utf-8")
            ).hexdigest(),
            "build": image.get("build"),
            "imageCreated": image.get("created"),
            "imageModified": image.get("modified"),
            "modifiedFile": image.get("modifiedFile"),
            "attribution": image.get("attribution"),
            "specificNode": {
                "id": specific.get("uuid"),
                "names": scientific_names(specific),
            },
            "generalNode": {
                "id": general.get("uuid"),
                "names": scientific_names(general),
            },
        },
        "specificNode": {
            "id": specific.get("uuid"),
            "title": relation(image, "specificNode").get("title"),
            "scientificNames": scientific_names(specific),
        },
        "generalNode": {
            "id": general.get("uuid"),
            "title": relation(image, "generalNode").get("title"),
            "scientificNames": scientific_names(general),
        },
        "matchMethod": match_method,
        "matchStatus": match_status,
        "retrievedAt": utc_now(),
    }


def validate_svg(content):
    try:
        root = ET.fromstring(content)
    except ET.ParseError as error:
        return False, f"invalid SVG XML: {error}"
    local = root.tag.rsplit("}", 1)[-1]
    if local != "svg":
        return False, f"root element is {local}, not svg"
    if len(content) < 100:
        return False, "SVG payload is too small"
    return True, None


def license_assessment(url):
    normalized = str(url or "").lower()
    conditions = []
    if "licenses/by" in normalized:
        conditions.append("attribution")
    if "-sa/" in normalized:
        conditions.append("share_alike")
    if "-nc" in normalized:
        conditions.append("noncommercial")
    if "-nd" in normalized:
        conditions.append("no_derivatives")
    if "publicdomain/zero/" in normalized:
        return {
            "category": "cc0",
            "status": "included",
            "conditions": ["public_domain_dedication"],
            "reason": "CC0 permits redistribution and reuse; attribution is encouraged by CladoVision.",
        }
    if "publicdomain/mark/" in normalized:
        return {
            "category": "public_domain_mark",
            "status": "included",
            "conditions": ["public_domain_mark"],
            "reason": "Source marks the work as public domain; creator attribution remains visible.",
        }
    if "licenses/by" in normalized and "no_derivatives" not in conditions:
        category = (
            "attribution_noncommercial_sharealike"
            if "noncommercial" in conditions and "share_alike" in conditions
            else "attribution_noncommercial"
            if "noncommercial" in conditions
            else "attribution_sharealike"
            if "share_alike" in conditions
            else "attribution_required"
        )
        return {
            "category": category,
            "status": "included_noncommercial_education",
            "conditions": conditions,
            "reason": (
                "CladoVision's stated ad-free, non-commercial educational use "
                "satisfies the NonCommercial basis; applicable attribution and "
                "ShareAlike obligations are recorded and displayed."
            ),
        }
    return {
        "category": "unclear_or_other",
        "status": "requires_review",
        "conditions": conditions,
        "reason": "Rights information is missing or requires individual review.",
    }


def license_metadata(url):
    normalized = str(url or "")
    lower = normalized.lower()
    if "publicdomain/zero/1.0" in lower:
        return {
            "name": "Creative Commons Zero v1.0 Universal",
            "abbreviation": "CC0 1.0",
            "version": "1.0",
            "canonicalUrl": normalized or None,
            "deedUrl": normalized or None,
        }
    if "publicdomain/mark/1.0" in lower:
        return {
            "name": "Creative Commons Public Domain Mark",
            "abbreviation": "PDM 1.0",
            "version": "1.0",
            "canonicalUrl": normalized or None,
            "deedUrl": normalized or None,
        }
    parts = lower.split("licenses/")
    if len(parts) == 2:
        code_version = parts[1].strip("/").split("/")
        if len(code_version) >= 2:
            code, version = code_version[0].upper(), code_version[1]
            abbreviation = f"CC {code} {version}"
            return {
                "name": f"Creative Commons {abbreviation}",
                "abbreviation": abbreviation,
                "version": version,
                "canonicalUrl": normalized or None,
                "deedUrl": normalized or None,
            }
    return {
        "name": None,
        "abbreviation": None,
        "version": None,
        "canonicalUrl": normalized or None,
        "deedUrl": normalized or None,
    }


def license_redistribution_status(url):
    assessment = license_assessment(url)
    return assessment["status"], None if assessment["status"].startswith(
        "included"
    ) else assessment["reason"]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser", type=Path, default=DEFAULT_BROWSER)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--build", type=int, required=True)
    parser.add_argument("--delay", type=float, default=0.6)
    parser.add_argument("--catalog-only", action="store_true")
    parser.add_argument("--no-download", action="store_true")
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()
    withdrawals = load_withdrawals()

    index, structure = enumerate_structure(args.browser)
    terminals = [
        record
        for record in structure.values()
        if record.get("childCount") == 0
    ]
    detail_index = load_detail_index(args.browser)
    for terminal in terminals:
        detail = detail_index.get(terminal["id"]) or {}
        placement_detail = detail.get("placement") or {}
        terminal["conceptId"] = (
            placement_detail.get("subjectId")
            if placement_detail.get("subjectType") == "taxon"
            else terminal.get("taxonId")
        )
        terminal["acceptedSynonyms"] = [
            {
                "placementId": placement_id,
                "scientificName": (
                    (detail_index.get(placement_id) or {}).get("usage") or {}
                ).get("scientificName"),
                "status": (
                    (detail_index.get(placement_id) or {}).get("usage") or {}
                ).get("status"),
            }
            for placement_id in detail.get("associatedSynonymPlacementIds") or []
            if (
                ((detail_index.get(placement_id) or {}).get("usage") or {}).get(
                    "status"
                )
                == "synonym"
            )
        ]
    by_name = defaultdict(list)
    for terminal in terminals:
        by_name[normalize_name(terminal.get("scientificName"))].append(terminal)
    images = fetch_catalog(args.output, args.build, args.delay, args.resume)
    exact_index, alias_index = build_image_index(images)
    working = load_working_reuse()
    working_by_identity = {
        (
            normalize_name(item["scientificName"]),
            str(item["sourceRecordId"] or ""),
        ): item
        for item in working
    }

    if args.catalog_only:
        print(json.dumps({
            "build": args.build,
            "images": len(images),
            "terminalPlacements": len(terminals),
        }, indent=2))
        return

    outcomes = []
    chosen_images = {}
    reused = 0
    for terminal in terminals:
        name_key = normalize_name(terminal.get("scientificName"))
        exact_images = exact_index.get(name_key, [])
        exact_nodes = {
            embedded_node(image, "specificNode").get("uuid")
            for image in exact_images
            if embedded_node(image, "specificNode").get("uuid")
        }
        placement_matches = by_name.get(name_key, [])
        base = {
            "placementId": terminal["id"],
            "componentId": terminal["componentId"],
            "scientificName": terminal.get("scientificName"),
            "authorship": terminal.get("authorship"),
            "rank": terminal.get("rank"),
            "taxonId": terminal.get("taxonId"),
            "usageId": terminal.get("usageId"),
            "sourceRecordId": terminal.get("sourceRecordId"),
            "classificationId": index["metadata"]["classificationId"],
            "releaseId": index["metadata"]["releaseId"],
            "provider": index["metadata"]["provider"],
            "providerRelease": index["metadata"]["providerRelease"],
            "association": None,
            "outcome": "no_image_found",
            "candidates": [],
        }
        reuse = working_by_identity.get((
            name_key,
            str(terminal.get("sourceRecordId") or ""),
        ))
        eligible_status = terminal.get("cladoVisionStatus") in {
            "accepted", "provisional",
        }
        if reuse and len(placement_matches) == 1 and eligible_status:
            image = next(
                (item for item in exact_images
                 if item.get("uuid") == reuse["image"].get("image_uuid")),
                None,
            )
            if image:
                chosen = image_record(
                    image,
                    "reused_verified_working_314_specific_node_exact",
                    "verified_direct",
                )
                chosen["reuse"] = {
                    "candidateId": reuse["candidateId"],
                    "originalAssertion": reuse["image"],
                }
                reused += 1
            else:
                chosen = None
        elif (
            eligible_status and
            len(placement_matches) == 1 and
            len(exact_nodes) == 1 and
            exact_images
        ):
            image = sorted(
                exact_images,
                key=lambda item: item.get("uuid") or "",
            )[0]
            chosen = image_record(
                image,
                "unique_col_name_exact_phylopic_specific_node",
                "verified_direct",
            )
        else:
            chosen = None

        withdrawn_image = None
        if chosen and is_withdrawn(chosen.get("imageId"), withdrawals):
            withdrawn_image = chosen
            chosen = None
        if chosen:
            base["association"] = chosen
            base["outcome"] = "verified_direct"
            chosen_images.setdefault(chosen["imageId"], chosen)
        elif withdrawn_image:
            base["outcome"] = "withdrawn"
            base["withdrawal"] = {
                **withdrawals[withdrawn_image["imageId"]],
                "imageId": withdrawn_image["imageId"],
            }
        elif exact_images and (len(placement_matches) > 1 or len(exact_nodes) > 1):
            base["outcome"] = "ambiguous_match"
            base["candidates"] = [
                image_record(
                    image,
                    "exact_name_multiple_col_or_phylopic_nodes",
                    "candidate",
                )
                for image in sorted(
                    exact_images,
                    key=lambda item: item.get("uuid") or "",
                )
            ]
        elif exact_images:
            base["outcome"] = "candidate_match"
            base["candidates"] = [
                image_record(
                    image,
                    "exact_specific_node_for_nonaccepted_taxonomy_usage",
                    "candidate",
                )
                for image in sorted(
                    exact_images,
                    key=lambda item: item.get("uuid") or "",
                )
            ]
        elif alias_index.get(name_key):
            base["outcome"] = "candidate_match"
            base["candidates"] = [
                image_record(
                    image,
                    "accepted_alternative_scientific_name_requires_review",
                    "candidate",
                )
                for image in sorted(
                    alias_index[name_key],
                    key=lambda item: item.get("uuid") or "",
                )
            ]
        else:
            synonym_name_keys = {
                normalize_name(item.get("scientificName"))
                for item in terminal.get("acceptedSynonyms") or []
                if item.get("scientificName")
            }
            synonym_exact_images = [
                image
                for key in synonym_name_keys
                for image in exact_index.get(key, [])
            ]
            if synonym_exact_images:
                base["outcome"] = "candidate_match"
                base["candidates"] = [
                    image_record(
                        image,
                        "confirmed_col_synonym_exact_phylopic_specific_node_requires_review",
                        "candidate",
                    )
                    for image in sorted(
                        synonym_exact_images,
                        key=lambda item: item.get("uuid") or "",
                    )
                ]
        outcomes.append(base)

    for image_id, association in chosen_images.items():
        local_path = args.output / "images" / f"{image_id}.svg"
        source_url = association.get("vectorSvgUrl") or association.get("sourceSvgUrl")
        redistribution, rights_error = license_redistribution_status(
            association.get("licenseUrl")
        )
        assessment = license_assessment(association.get("licenseUrl"))
        association["rightsAssessment"] = assessment
        association["license"] = license_metadata(
            association.get("licenseUrl")
        )
        association["redistribution"] = {
            "status": redistribution,
            "basis": association.get("licenseUrl"),
            "error": rights_error,
        }
        if redistribution == "requires_review":
            association["localPath"] = None
            association["validation"] = {
                "status": "acquisition_failure",
                "error": rights_error,
            }
            continue
        if args.no_download or not source_url:
            association["localPath"] = None
            association["validation"] = {
                "status": "not_acquired",
                "error": "SVG download disabled or URL unavailable",
            }
            continue
        try:
            if local_path.exists():
                content = local_path.read_bytes()
            else:
                content, _, headers = request_bytes(source_url)
                local_path.parent.mkdir(parents=True, exist_ok=True)
                local_path.write_bytes(content)
            valid, error = validate_svg(content)
            association.update({
                "localPath": (
                    f"data/col-base-phylopic-v1/images/{image_id}.svg"
                ),
                "validation": {
                    "status": "valid_svg" if valid else "invalid_svg",
                    "error": error,
                    "byteLength": len(content),
                    "sha256": hashlib.sha256(content).hexdigest(),
                    "contentType": "image/svg+xml",
                },
            })
            association["cladoVisionModifications"] = [
                "No SVG content modification; displayed with application-controlled sizing and opacity."
            ]
            if not valid:
                local_path.unlink(missing_ok=True)
        except Exception as error:
            association["localPath"] = None
            association["validation"] = {
                "status": "acquisition_failure",
                "error": str(error),
            }

    for item in outcomes:
        validation_status = (
            (item.get("association") or {}).get("validation") or {}
        ).get("status")
        if validation_status in {"invalid_svg", "acquisition_failure"}:
            item["outcome"] = "acquisition_validation_failure"
    outcome_by_placement = {
        item["placementId"]: item for item in outcomes
    }
    children = defaultdict(list)
    for record in structure.values():
        if record.get("parentId") in structure:
            children[record["parentId"]].append(record["id"])
    component_by_node = {}
    for component in index["components"]:
        stack = [component["componentId"]]
        while stack:
            node_id = stack.pop()
            if node_id in component_by_node:
                continue
            component_by_node[node_id] = component["componentId"]
            stack.extend(children[node_id])
    postorder = []
    stack = [component["componentId"] for component in index["components"]]
    while stack:
        node_id = stack.pop()
        postorder.append(node_id)
        stack.extend(children[node_id])
    representative_pools = {}
    eligible_lower_ranks = {
        "species", "subspecies", "variety", "form", "subform",
    }
    for node_id in reversed(postorder):
        record = structure[node_id]
        outcome = outcome_by_placement.get(node_id)
        if not children[node_id]:
            if (
                outcome
                and outcome["outcome"] == "verified_direct"
                and record.get("cladoVisionStatus") in {"accepted", "provisional"}
            ):
                representative_pools[node_id] = [{
                    "placementId": node_id,
                    "conceptId":
                        record.get("conceptId") or record.get("taxonId"),
                    "scientificName": record.get("scientificName"),
                    "rank": record.get("rank"),
                    "usageStatus": record.get("cladoVisionStatus"),
                    "imageId": outcome["association"]["imageId"],
                    "outcome": "verified_direct",
                    "validationStatus":
                        outcome["association"]["validation"]["status"],
                    "redistributionStatus":
                        outcome["association"]["redistribution"]["status"],
                }]
            else:
                representative_pools[node_id] = []
        else:
            representative_pools[node_id] = select_representative_pool(
                node_id,
                children[node_id],
                representative_pools,
            )

    representative_buckets = defaultdict(list)
    for node_id, pool in representative_pools.items():
        record = structure[node_id]
        rank = str(record.get("rank") or "").casefold()
        if (
            not rank
            or rank in eligible_lower_ranks
            or not pool
        ):
            continue
        representative_buckets[fnv1a_bucket(node_id)].append({
            "ancestorId": node_id,
            "componentId": component_by_node.get(node_id),
            "rank": record.get("rank"),
            "scientificName": record.get("scientificName"),
            "representatives": pool,
        })
    for bucket_id in range(BUCKETS):
        records = representative_buckets.get(bucket_id, [])
        write_json(
            args.output / "representatives"
            / f"representative-{bucket_id:03d}.json.gz",
            {"bucket": bucket_id, "records": records},
            compressed=True,
        )
    grouped = defaultdict(list)
    for outcome in outcomes:
        grouped[fnv1a_bucket(outcome["placementId"])].append(outcome)
    association_buckets = 0
    for bucket_id in range(BUCKETS):
        records = grouped.get(bucket_id, [])
        write_json(
            args.output / "associations"
            / f"association-{bucket_id:03d}.json.gz",
            {"bucket": bucket_id, "records": records},
            compressed=True,
        )
        association_buckets += 1

    outcome_counts = Counter(item["outcome"] for item in outcomes)
    rank_counts = Counter(item["rank"] for item in outcomes)
    def major_group(terminal):
        current = terminal
        seen = set()
        while (
            current.get("parentId") in structure and
            current.get("parentId") not in seen
        ):
            parent = structure[current["parentId"]]
            if parent.get("parentId") == "pe:classification-placement:1588d506-4fae-49a7-9d9d-7e61618e2bed":
                return parent.get("scientificName") or "Unresolved tetrapod branch"
            seen.add(current.get("parentId"))
            current = parent
        if terminal["componentId"] != (
            "pe:classification-placement:1588d506-4fae-49a7-9d9d-7e61618e2bed"
        ):
            root = structure.get(terminal["componentId"]) or {}
            return root.get("scientificName") or "Other retained component"
        return "Tetrapoda"

    verified_by_group = Counter()
    total_by_group = Counter()
    outcomes_by_placement = {
        item["placementId"]: item for item in outcomes
    }
    for terminal in terminals:
        group = major_group(terminal)
        total_by_group[group] += 1
        if outcomes_by_placement[terminal["id"]]["outcome"] == "verified_direct":
            verified_by_group[group] += 1
    unique_assets = {
        item["association"]["imageId"]
        for item in outcomes
        if item["association"] and
        item["association"].get("validation", {}).get("status") == "valid_svg"
    }
    for path in (args.output / "images").glob("*.svg"):
        if path.stem not in unique_assets:
            path.unlink()
    failures = sum(
        1
        for item in outcomes
        if (item.get("association") or {}).get("validation", {}).get("status")
        in {"invalid_svg", "acquisition_failure"}
    )
    rights_counts = Counter(
        (
            item.get("association") or {}
        ).get("rightsAssessment", {}).get("category", "not_assessed")
        for item in outcomes
        if item.get("association")
    )
    missing_creator = sum(
        1
        for image_id, association in chosen_images.items()
        if not association.get("creator", {}).get("name")
    )
    summary = {
        "schemaVersion": "1.0",
        "generatedAt": utc_now(),
        "phylopicBuild": args.build,
        "catalogueImageCount": len(images),
        "terminalPlacements": len(terminals),
        "uniqueTaxonomicConcepts": len({
            item.get("conceptId")
            for item in terminals
            if item.get("conceptId")
        }),
        "outcomes": dict(outcome_counts),
        "rankBreakdown": dict(rank_counts),
        "verifiedDirectAssociations": outcome_counts["verified_direct"],
        "candidateAssociations": outcome_counts["candidate_match"],
        "ambiguousMatches": outcome_counts["ambiguous_match"],
        "noImages": outcome_counts["no_image_found"],
        "acquisitionValidationFailures": failures,
        "uniqueValidSvgAssets": len(unique_assets),
        "associationBucketCount": association_buckets,
        "reusedWorking314Associations": reused,
        "rightsCategories": dict(rights_counts),
        "missingCreatorMetadata": missing_creator,
        "majorGroupBreakdown": {
            group: {
                "terminalPlacements": sum(
                    total
                    for name, total in total_by_group.items()
                    if (
                        name == group
                        if group != "Other retained components"
                        else name not in {
                            "Amphibia", "Aves", "Mammalia", "Reptilia",
                        }
                    )
                ),
                "verifiedDirectAssociations": sum(
                    verified_by_group[name]
                    for name in verified_by_group
                    if (
                        name == group
                        if group != "Other retained components"
                        else name not in {
                            "Amphibia", "Aves", "Mammalia", "Reptilia",
                        }
                    )
                ),
            }
            for group in [
                "Amphibia", "Aves", "Mammalia", "Reptilia",
                "Other retained components",
            ]
        },
    }
    snapshot_pages = sorted(
        (args.output / "source-snapshot/pages").glob("page-*.json.gz")
    )
    source_snapshot = {
        "provider": "PhyloPic",
        "build": args.build,
        "pageCount": len(snapshot_pages),
        "pageSha256": {
            path.name: hashlib.sha256(path.read_bytes()).hexdigest()
            for path in snapshot_pages
        },
    }
    write_json(args.output / "manifest.json", {
        "schemaVersion": "1.0",
        "kind": "col-base-phylopic-associations",
        "classificationId": index["metadata"]["classificationId"],
        "releaseId": index["metadata"]["releaseId"],
        "phylopicBuild": args.build,
        "bucketCount": BUCKETS,
        "sourceSnapshot": source_snapshot,
        "representativeIndex": {
            "bucketCount": BUCKETS,
            "limitPerAncestor": REPRESENTATIVE_LIMIT,
            "eligibleRanks": "above species rank",
        },
        "summary": summary,
    })
    write_json(args.output / "coverage-report.json", summary)
    rights_audit = []
    for image_id, association in sorted(chosen_images.items()):
        rights_audit.append({
            "imageId": image_id,
            "title": association.get("title"),
            "creator": association.get("creator"),
            "uploader": association.get("uploader"),
            "sourceLicense": association.get("sourceLicense"),
            "license": association.get("license"),
            "rightsAssessment": association.get("rightsAssessment"),
            "redistribution": association.get("redistribution"),
            "included": (
                association.get("validation", {}).get("status") == "valid_svg"
            ),
            "dispositionReason": (
                None
                if association.get("validation", {}).get("status") == "valid_svg"
                else association.get("validation", {}).get("error")
            ),
            "withdrawn": is_withdrawn(image_id, withdrawals),
        })
    candidate_images = {}
    for outcome in outcomes:
        for candidate in outcome.get("candidates") or []:
            image_id = candidate.get("imageId")
            if not image_id or image_id in chosen_images:
                continue
            assessment = license_assessment(candidate.get("licenseUrl"))
            candidate_images[image_id] = {
                "imageId": image_id,
                "title": candidate.get("title"),
                "creator": candidate.get("creator"),
                "uploader": candidate.get("uploader"),
                "sourceLicense": candidate.get("sourceLicense"),
                "license": license_metadata(candidate.get("licenseUrl")),
                "rightsAssessment": assessment,
                "redistribution": {
                    "status": assessment["status"],
                    "basis": candidate.get("licenseUrl"),
                    "error": (
                        None
                        if assessment["status"].startswith("included")
                        else assessment["reason"]
                    ),
                },
                "included": False,
                "dispositionReason": (
                    "Candidate or ambiguous taxonomy match retained for review; "
                    "not a verified direct association."
                ),
                "withdrawn": is_withdrawn(image_id, withdrawals),
            }
    rights_audit.extend(candidate_images.values())
    write_json(args.output / "rights-audit.json", {
        "schemaVersion": "1.0",
        "generatedAt": utc_now(),
        "artworkRecordCount": len(rights_audit),
        "includedArtworkCount": len(chosen_images),
        "candidateOrAmbiguousArtworkCount": len(candidate_images),
        "records": rights_audit,
    })
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
