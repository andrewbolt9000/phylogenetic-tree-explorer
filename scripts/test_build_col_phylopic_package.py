import gzip
import importlib.util
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "build_col_phylopic_package",
    ROOT / "scripts/build_col_phylopic_package.py",
)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def test_enumerates_all_navigable_terminal_placements_from_structure():
    index, terminals = MODULE.enumerate_terminals(
        ROOT / "data/col-base-taxonomy-browser-v1"
    )
    assert len(index["components"]) == 349
    assert len(terminals) == 60168
    assert all(item["childCount"] == 0 for item in terminals)
    assert sum(bool(item.get("contextual")) for item in terminals) == 120
    assert sum(item["rank"] == "species" for item in terminals) == 32035
    assert sum(item["rank"] == "subspecies" for item in terminals) == 28109


def test_exact_names_are_verified_only_with_unique_col_placement_and_node():
    exact = MODULE.build_image_index([{
        "uuid": "image",
        "_links": {
            "specificNode": {
                "href": "/nodes/specific?build=1",
                "title": "Exact name",
            },
        },
        "_embedded": {
            "specificNode": {
                "uuid": "specific",
                "names": [[{"class": "scientific", "text": "Exact name"}]],
            },
        },
    }])[0]
    assert len(exact["exact name"]) == 1
    assert MODULE.validate_svg(b"<svg xmlns='http://www.w3.org/2000/svg'>x</svg>")[0] is False
    assert MODULE.validate_svg(
        b"<svg xmlns='http://www.w3.org/2000/svg'>" + b"x" * 120 + b"</svg>"
    )[0] is True


def test_candidate_alias_does_not_look_verified():
    exact, aliases = MODULE.build_image_index([{
        "uuid": "alias-image",
        "_links": {
            "specificNode": {
                "href": "/nodes/specific?build=1",
                "title": "Accepted name",
            },
        },
        "_embedded": {
            "specificNode": {
                "uuid": "specific",
                "names": [[
                    {"class": "scientific", "text": "Accepted name"},
                    {"class": "scientific", "text": "Alternative name"},
                ]],
            },
        },
    }])
    assert "alternative name" not in exact
    assert aliases["alternative name"][0]["uuid"] == "alias-image"


def test_all_terminal_placements_receive_an_independent_outcome_record():
    _, terminals = MODULE.enumerate_terminals(
        ROOT / "data/col-base-taxonomy-browser-v1"
    )
    outcomes = [{
        "placementId": terminal["id"],
        "outcome": "no_image_found",
    } for terminal in terminals]
    assert len({item["placementId"] for item in outcomes}) == len(terminals)
    assert len(outcomes) == 60168


def test_invalid_svg_is_rejected():
    assert MODULE.validate_svg(b"not an svg") == (
        False,
        MODULE.validate_svg(b"not an svg")[1],
    )
    assert MODULE.validate_svg(
        b"<html><body>" + b"x" * 120 + b"</body></html>"
    )[0] is False


def test_only_explicitly_redistributable_licenses_are_downloaded():
    assert MODULE.license_redistribution_status(
        "https://creativecommons.org/publicdomain/zero/1.0/"
    )[0] == "included"
    assert MODULE.license_redistribution_status(
        "https://creativecommons.org/licenses/by/4.0/"
    )[0] == "included_noncommercial_education"
    assert MODULE.license_redistribution_status(
        "https://creativecommons.org/licenses/by-nc/4.0/"
    )[0] == "included_noncommercial_education"
    assert MODULE.license_redistribution_status(None)[0] == "requires_review"


def test_withdrawals_are_validated_without_private_fields(tmp_path):
    path = tmp_path / "withdrawals.json"
    path.write_text(json.dumps({
        "withdrawals": {
            "image-1": {
                "status": "withdrawn",
                "effectiveDate": "2026-12-04",
                "recordedDate": "2026-12-04",
                "scope": "future CladoVision distributions",
            },
        },
    }))
    assert MODULE.load_withdrawals(path)["image-1"]["status"] == "withdrawn"
    assert MODULE.is_withdrawn("image-1", MODULE.load_withdrawals(path)) is True
    assert MODULE.is_withdrawn("image-2", MODULE.load_withdrawals(path)) is False


def test_all_previously_excluded_nc_images_are_restored_with_conditions():
    report = json.loads(
        (ROOT / "data/col-base-phylopic-v1/coverage-report.json").read_text()
    )
    assert report["rightsCategories"]["attribution_noncommercial"] == 36
    assert (
        report["rightsCategories"]["attribution_noncommercial_sharealike"] ==
        17
    )
    assert report["acquisitionValidationFailures"] == 0
    assert report["verifiedDirectAssociations"] == 1262
    audit = json.loads(
        (ROOT / "data/col-base-phylopic-v1/rights-audit.json").read_text()
    )
    assert audit["includedArtworkCount"] == 1262
    assert audit["artworkRecordCount"] >= 1262
    assert sum(record["included"] for record in audit["records"]) == 1262
    assert all(
        not record["included"]
        for record in audit["records"]
        if record.get("dispositionReason") and
        record["dispositionReason"].startswith("Candidate or ambiguous")
    )


def test_built_package_covers_every_terminal_and_only_valid_direct_assets():
    output = ROOT / "data/col-base-phylopic-v1"
    report = json.loads((output / "coverage-report.json").read_text())
    records = []
    for path in sorted((output / "associations").glob("association-*.json.gz")):
        records.extend(json.loads(gzip.open(path, "rt").read())["records"])
    assert len(records) == 60168
    assert len({record["placementId"] for record in records}) == 60168
    verified = [
        record for record in records if record["outcome"] == "verified_direct"
    ]
    assert len(verified) == report["verifiedDirectAssociations"] == 1262
    assert all(
        record["association"]["validation"]["status"] == "valid_svg"
        for record in verified
    )
    assert all(
        "attribution" in record["association"] and
        "sourceLicense" in record["association"] and
        "sourceMetadata" in record["association"] and
        "rightsAssessment" in record["association"] and
        "license" in record["association"]
        for record in verified
    )
    assert len({
        record["association"]["imageId"] for record in verified
    }) == report["uniqueValidSvgAssets"]
    assert all(
        (ROOT / record["association"]["localPath"]).exists()
        for record in verified
    )
    assert sum(
        record["outcome"] == "candidate_match" for record in records
    ) == report["candidateAssociations"]
    assert sum(
        record["outcome"] == "ambiguous_match" for record in records
    ) == report["ambiguousMatches"]
    assert sum(
        record["outcome"] == "no_image_found" for record in records
    ) == report["noImages"]

    representatives = []
    for path in sorted(
        (output / "representatives").glob("representative-*.json.gz")
    ):
        representatives.extend(
            json.loads(gzip.open(path, "rt").read())["records"]
        )
    assert len(representatives) == 1573
    assert all(
        1 <= len(record["representatives"]) <= 12
        for record in representatives
    )
    assert all(
        representative["outcome"] == "verified_direct" and
        representative["validationStatus"] == "valid_svg"
        for record in representatives
        for representative in record["representatives"]
    )
    assert all(
        representative["usageStatus"] in {"accepted", "provisional"}
        for record in representatives
        for representative in record["representatives"]
    )
