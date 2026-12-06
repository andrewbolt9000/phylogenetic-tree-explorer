#!/usr/bin/env python3
import hashlib
import json
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data/source-snapshots"
RAW = ROOT / "data/initial_lists/raw_source"
PROVIDERS = ROOT / "data/providers"


def typed_id(source_key):
    digest = hashlib.sha256(source_key.encode()).digest()
    raw = bytearray(digest[:16])
    raw[6] = (raw[6] & 0x0f) | 0x40
    raw[8] = (raw[8] & 0x3f) | 0x80
    return f"pe:snapshot:{uuid.UUID(bytes=bytes(raw))}"


def file_record(path, role="raw_snapshot", record_count=None):
    path = Path(path)
    data = path.read_bytes()
    return {
        "path": str(path.relative_to(ROOT)),
        "sha256": hashlib.sha256(data).hexdigest(),
        "sizeBytes": len(data),
        "role": role,
        "recordCount": record_count,
        "originalFilename": path.name,
    }


def directory_files(directory, role="raw_snapshot", exclusions=()):
    files = []
    for path in sorted(Path(directory).rglob("*")):
        if not path.is_file():
            continue
        if path.name.startswith(".") or any(str(path).endswith(item) for item in exclusions):
            continue
        files.append(file_record(path, role))
    return files


def manifest(**kwargs):
    files = kwargs.pop("files")
    source_key = kwargs.pop("sourceKey")
    return {
        "schemaVersion": "1.0",
        "snapshotId": typed_id(source_key),
        "provider": kwargs.pop("provider"),
        "release": kwargs.pop("release"),
        "coverageStatus": kwargs.pop("coverageStatus"),
        "publicationDate": kwargs.pop("publicationDate", None),
        "retrievalDate": kwargs.pop("retrievalDate", None),
        "coverage": kwargs.pop("coverage"),
        "files": files,
        "provenance": {
            "sourceKey": source_key,
            "sources": kwargs.pop("sources"),
            "transformations": kwargs.pop("transformations"),
        },
        "licensing": kwargs.pop("licensing"),
        "acquisition": kwargs.pop("acquisition", {
            "required": False,
            "target": None,
            "method": None,
            "checks": [],
            "restrictions": [],
        }),
    }


def write(name, value):
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / name).write_text(json.dumps(value, indent=2) + "\n")


def main():
    mdd_raw = RAW / "MDD"
    mdd_files = directory_files(mdd_raw)
    mdd_files.append(file_record(
        PROVIDERS / "mdd-v2.5/source-snapshot.json",
        "source_metadata",
    ))
    write("mdd-v2.5.snapshot-manifest.json", manifest(
        sourceKey="mdd:v2.5:0d07a7e9409712fa86c1e3afadcf4c67bf4f9e16d5693a878e11ec1bf6860493:6467d05eef4a45fddf2cab97fcd6dd19aeb1b4da3d70ff6d23e92c99351cdfd4",
        provider="Mammal Diversity Database",
        release="v2.5",
        coverageStatus="complete",
        publicationDate="2026-07-28",
        coverage={
            "scope": "MDD global mammal release species, synonyms, change, metadata, type-specimen, and release files retained locally.",
            "recordCounts": {"species": 6904, "synonyms": 66616},
            "completenessBasis": "release metadata claims 6,904 species; retained species/synonym CSV hashes match the prepared snapshot records.",
            "limitations": ["Retrieval timestamp is unknown. Public redistribution rights have not been verified."],
        },
        files=mdd_files,
        sources=[{
            "providerRelease": "v2.5",
            "method": "retained local provider release",
            "sourceRecordId": "MDD release files",
        }],
        transformations=["Ingestion normalized underscore scientific names and preserved original source fields in data/providers/mdd-v2.5/."],
        licensing={
            "license": None,
            "attribution": "Mammal Diversity Database v2.5; Zenodo citation is retained in source release metadata.",
            "redistributionStatus": "review_required",
            "notes": ["Source snapshot says exact original bytes are retained; public redistribution remains unverified."],
        },
    ))

    avilist_files = [
        file_record(RAW / "AviList-v2026-20Oct2026-short-version.xlsx"),
        file_record(RAW / "AviList-v2026-20Oct2026-extended-version.xlsx"),
        file_record(PROVIDERS / "avilist-v2026/source-snapshot.json", "source_metadata"),
    ]
    write("avilist-v2026.snapshot-manifest.json", manifest(
        sourceKey="avilist:v2026:4c4dd5636c4f61f574c078102eef585a5b88da72334f95f20a5192a3642faf46:df031d392b766673ce8a9eb37b8e57a91baabf9576b6b2bcfd6cf9aa4902797d",
        provider="AviList",
        release="v2026",
        coverageStatus="complete",
        publicationDate="2026-10-20",
        coverage={
            "scope": "Complete retained short and extended v2026 workbooks, including all six worksheets in each.",
            "recordCounts": {"mainRowsPerWorkbook": 36165, "sourceRowsCombined": 79848},
            "completenessBasis": "Both official workbook variants are retained and their hashes match the ingestion build manifest.",
            "limitations": ["Retrieval timestamp is unknown.", "The two workbook variants are separately retained even where rows duplicate."],
        },
        files=avilist_files,
        sources=[{"providerRelease": "v2026", "method": "retained local XLSX workbooks", "sourceRecordId": "AviList-v2026-20Oct2026"}],
        transformations=["Workbook XML was parsed without changing the retained XLSX files."],
        licensing={
            "license": "CC BY 4.0 documented in retained metadata",
            "attribution": "AviList Core Team, AviList v2026, https://doi.org/10.2173/avilist.v2026",
            "redistributionStatus": "review_required",
            "notes": ["Individual workbook sheets may contain material with source-specific terms; retain the official citation."],
        },
    ))

    reptile_files = [
        file_record(RAW / "reptile_checklist_2026_10.xlsx"),
        file_record(PROVIDERS / "reptile-database-2026/source-snapshot.json", "source_metadata"),
    ]
    write("reptile-database-2026.snapshot-manifest.json", manifest(
        sourceKey="reptile-database:2026:463275b93d1f2efc5dd467a120f380aa977d69ec7819a2cab2b7ae21a7bf88c5",
        provider="Reptile Database",
        release="2026-10-01",
        coverageStatus="complete",
        publicationDate="2026-10-01",
        coverage={
            "scope": "Complete retained checklist workbook with main, changes, and release-note sheets.",
            "recordCounts": {"mainRecords": 12687, "sourceRows": 12901, "changeRows": 206},
            "completenessBasis": "Workbook hash and sheet/source row counts match the retained source-snapshot and build manifests.",
            "limitations": ["Retrieval timestamp is unknown.", "Twenty-one rows do not have source record IDs in the prepared main output."],
        },
        files=reptile_files,
        sources=[{"providerRelease": "2026-10-01", "method": "retained XLSX workbook", "sourceRecordId": "reptile_checklist_2026_10.xlsx"}],
        transformations=["Workbook XML was parsed into prepared main/change/release-note records without altering source bytes."],
        licensing={
            "license": None,
            "attribution": "Uetz P., Freed P., Kudera J. & Hošek J. (eds.), The Reptile Database",
            "redistributionStatus": "review_required",
            "notes": ["The retained source snapshot records attribution but not a repository-verified redistribution license."],
        },
    ))

    for variant, directory, source_key, release, coverage_counts, date in [
        (
            "catalogue-of-life-base-26.10",
            RAW / "catalogueoflife_small",
            "catalogue-of-life:base:26.10:2c703851ad70f06d525682b14a652bf0488d52d3c5259e49264cfe01088a7809",
            "COL26.10 Base, dataset 316595",
            {"nameUsages": 5444695, "nameRelations": 1269276, "references": 1631160, "vernacularNames": 189964},
            "2026-10-14",
        ),
        (
            "catalogue-of-life-xr-26.10",
            RAW / "catalogueoflife extended",
            "catalogue-of-life:xr:26.10:retained-raw-directory",
            "COL26.10 XR, dataset 316691",
            {},
            "2026-10-16",
        ),
    ]:
        files = directory_files(directory)
        files.append(file_record(directory / "metadata.yaml", "source_metadata"))
        # metadata.yaml was already included as raw; replace duplicate with one metadata-role record.
        seen = set()
        files = [item for item in files if not (item["path"] in seen or seen.add(item["path"]))]
        write(f"{variant}.snapshot-manifest.json", manifest(
            sourceKey=source_key,
            provider="Catalogue of Life",
            release=release,
            coverageStatus="complete",
            publicationDate=date,
            coverage={
                "scope": "Complete retained ColDP archive directory, including primary tables, references, metadata, and XR source YAML records where applicable.",
                "recordCounts": coverage_counts,
                "completenessBasis": "All files under the retained ColDP directory are checksummed; Base matches the existing source snapshot, while XR is reconstructed directly from its retained directory and metadata.",
                "limitations": [
                    "Retained CoL Base diagnostics contain broken foreign-key and malformed-row findings; the release is retained, not assumed globally error-free.",
                    "XR record counts and a separate prepared provenance manifest still require generation during ingestion.",
                ],
            },
            files=files,
            sources=[{
                "providerRelease": release,
                "method": "retained ColDP directory",
                "sourceRecordId": directory.name,
            }],
            transformations=["None to raw ColDP files. Existing indexes and prepared records are derived outputs, not source snapshots."],
            licensing={
                "license": "CC BY 4.0 stated in project provider metadata",
                "attribution": "Catalogue of Life, release identified in metadata.yaml and DOI therein.",
                "redistributionStatus": "permitted",
                "notes": ["Retain DOI, dataset key, issue date, and provider attribution from metadata.yaml."],
            },
        ))

    audit_specs = [
        (
            "ncbi-taxonomy-audit-2026-11-20.snapshot-manifest.json",
            "NCBI Taxonomy",
            "audit snapshot 2026-11-20",
            "ncbi:taxonomy:audit:2026-11-20",
            [
                ROOT / "data/initial_lists/cladovision_ncbi_taxonomy_audit_2026-11-20.csv",
                ROOT / "data/initial_lists/cladovision_ncbi_taxonomy_audit_2026-11-20_report.txt",
                ROOT / "data/initial_lists/cladovision_initial_500_cross_source_taxonomic_comparison_NCBI_2026-11-20.csv",
            ],
            {
                "scope": "500-candidate NCBI audit assertions only; the taxdump source archive is not retained.",
                "recordCounts": {"candidateAuditRows": 500},
                "completenessBasis": "No NCBI taxdump archive exists in retained raw_source inputs; manifest intentionally records audit coverage, not a complete source snapshot.",
                "limitations": ["Cannot reproduce complete NCBI taxonomy from retained files.", "Historical acquisition date and archive SHA are recorded in candidate assertions, but raw bytes are unavailable."],
            },
            "https://ftp.ncbi.nlm.nih.gov/pub/taxonomy/",
            "Acquire a dated taxdmp.zip or new_taxdump.zip plus its .md5 and README; record the archive timestamp and retain exact bytes before deleting or replacing prior snapshots.",
            "NCBI taxonomy archives are published by NCBI; preserve NCBI terms, citation, and any reuse notices from the selected download.",
        ),
        (
            "asw-audit-2026-11-20.snapshot-manifest.json",
            "Amphibian Species of the World",
            "6.2 candidate audit 2026-11-20",
            "asw:6.2:audit:2026-11-20",
            [
                ROOT / "data/initial_lists/cladovision_amphibian_taxonomic_audit_ASW_6.2_2026-11-20.csv",
                ROOT / "data/initial_lists/cladovision_amphibian_taxonomic_audit_ASW_6.2_2026-11-20_report.txt",
                ROOT / "data/initial_lists/cladovision_initial_500_cross_source_taxonomic_comparison_NCBI_2026-11-20.csv",
            ],
            {
                "scope": "100-candidate ASW audit assertions only; no complete ASW release or raw archive is retained.",
                "recordCounts": {"candidateAuditRows": 100},
                "completenessBasis": "Audit rows and report are retained; no complete ASW source export is present.",
                "limitations": ["Cannot reconstruct ASW 6.2 from retained files.", "Site version and retrieval date are represented by per-candidate audit evidence only."],
            },
            "https://amphibiansoftheworld.amnh.org/",
            "Obtain an AMNH-approved complete, versioned ASW export or documented bulk endpoint; retain the response/body, endpoint, license, access date, and exact ASW version before ingestion.",
            "AMNH/ASW terms and redistribution permissions were not verified in the retained evidence; do not bulk-scrape candidate pages as a substitute.",
        ),
    ]
    for filename, provider, release, source_key, paths, coverage, target, method, license_note in audit_specs:
        write(filename, manifest(
            sourceKey=source_key,
            provider=provider,
            release=release,
            coverageStatus="audit_only",
            coverage=coverage,
            files=[file_record(path, "audit_evidence") for path in paths],
            sources=[{"providerRelease": release, "method": "candidate-audit evidence only", "sourceRecordId": path.name} for path in paths],
            transformations=["No complete source reconstruction claimed. Candidate audits are not provider snapshots."],
            licensing={
                "license": None,
                "attribution": provider,
                "redistributionStatus": "unknown",
                "notes": [license_note],
            },
            acquisition={
                "required": True,
                "target": target,
                "method": method,
                "checks": [
                    "Verify claimed provider version against response metadata.",
                    "Compute SHA-256 for every acquired raw file.",
                    "Retain acquisition date, URL/endpoint, terms, and exact bytes.",
                    "Record whether redistribution is permitted before publication.",
                ],
                "restrictions": [license_note],
            },
        ))


if __name__ == "__main__":
    main()
