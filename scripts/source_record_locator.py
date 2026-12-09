#!/usr/bin/env python3
"""Immutable source-record locators and exact bounded retrieval."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import sys
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator

csv.field_size_limit(sys.maxsize)


class SourceLocatorError(ValueError):
    """Raised when an immutable source record cannot be retrieved safely."""


def deterministic_uuid(record_type: str, source_key: str) -> str:
    raw = bytearray(
        hashlib.sha256(f"{record_type}\0{source_key}".encode("utf-8")).digest()[:16]
    )
    raw[6] = (raw[6] & 0x0F) | 0x40
    raw[8] = (raw[8] & 0x3F) | 0x80
    return f"pe:{record_type}:{uuid.UUID(bytes=bytes(raw))}"


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


@dataclass(frozen=True)
class ParsedSourceRecord:
    record_ordinal: int
    provider_record_id: str | None
    fields: dict[str, str]
    raw_fields: list[str]
    header: list[str]
    byte_offset: int
    byte_length: int
    raw_bytes: bytes
    physical_line_number: int | None = None

    @property
    def record_hash(self) -> str:
        return hashlib.sha256(self.raw_bytes).hexdigest()


class TrackingBinaryLines:
    """Adapt binary lines to csv.reader while retaining exact byte boundaries."""

    def __init__(self, source):
        self.source = source
        self.byte_offset = 0
        self.line_number = 0

    def __iter__(self):
        return self

    def __next__(self) -> str:
        raw = self.source.readline()
        if raw == b"":
            raise StopIteration
        self.byte_offset += len(raw)
        self.line_number += 1
        encoding = "utf-8-sig" if self.line_number == 1 else "utf-8"
        return raw.decode(encoding)


def iter_tsv_records(
    path: Path,
    *,
    id_field: str,
) -> Iterator[ParsedSourceRecord]:
    yield from iter_delimited_records(path, delimiter="\t", id_field=id_field)


def iter_physical_tsv_records(
    path: Path,
    *,
    id_field: str,
    expected_header: list[str] | None = None,
) -> Iterator[ParsedSourceRecord]:
    """Parse literal TSV physical lines without CSV quote interpretation.

    Header line 1 is excluded from the data ordinal. The first data line has
    record_ordinal=1, including malformed and semantically invalid rows.
    """
    with path.open("rb") as source:
        raw_header = source.readline()
        if not raw_header:
            raise SourceLocatorError(f"missing TSV header: {path}")
        header_bytes = raw_header.rstrip(b"\r\n")
        try:
            header = header_bytes.decode("utf-8").split("\t")
        except UnicodeDecodeError as error:
            raise SourceLocatorError(f"TSV header is not UTF-8: {path}") from error
        if expected_header is not None and header != expected_header:
            raise SourceLocatorError(
                f"TSV header mismatch: {path}: expected {expected_header!r}, got {header!r}"
            )
        byte_offset = len(raw_header)
        for physical_line_number, raw_line in enumerate(source, start=2):
            byte_length = len(raw_line)
            content = raw_line.rstrip(b"\r\n")
            row = content.decode("utf-8").split("\t")
            record_ordinal = physical_line_number - 1
            fields = dict(zip(header, row)) if len(row) == len(header) else {}
            yield ParsedSourceRecord(
                record_ordinal=record_ordinal,
                provider_record_id=(
                    fields.get(id_field) or None
                    if len(row) == len(header)
                    else None
                ),
                fields=fields,
                raw_fields=row,
                header=header,
                byte_offset=byte_offset,
                byte_length=byte_length,
                raw_bytes=raw_line,
                physical_line_number=physical_line_number,
            )
            byte_offset += byte_length


def iter_delimited_records(
    path: Path,
    *,
    delimiter: str,
    id_field: str,
) -> Iterator[ParsedSourceRecord]:
    if delimiter == "\t":
        yield from iter_physical_tsv_records(path, id_field=id_field)
        return

    """Stream non-TSV delimited records with exact byte ranges."""

    with path.open("rb") as source:
        lines = TrackingBinaryLines(source)
        reader = csv.reader(lines, delimiter=delimiter, quotechar='"')
        try:
            header = next(reader)
        except StopIteration as error:
            raise SourceLocatorError(f"missing TSV header: {path}") from error
        start_offset = lines.byte_offset
        for ordinal, row in enumerate(reader, start=1):
            end_offset = lines.byte_offset
            byte_length = end_offset - start_offset
            source.seek(start_offset)
            raw_bytes = source.read(byte_length)
            yield ParsedSourceRecord(
                record_ordinal=ordinal,
                provider_record_id=(
                    dict(zip(header, row)).get(id_field) or None
                    if len(row) == len(header)
                    else None
                ),
                fields=dict(zip(header, row)) if len(row) == len(header) else {},
                raw_fields=row,
                header=header,
                byte_offset=start_offset,
                byte_length=byte_length,
                raw_bytes=raw_bytes,
            )
            start_offset = end_offset


def source_record_locator(
    *,
    snapshot_id: str,
    source_file: str,
    source_table: str,
    record: ParsedSourceRecord,
) -> dict:
    occurrence_key = (
        f"{snapshot_id}:{source_file}:{record.record_ordinal}"
    )
    return {
        "sourceSnapshotId": snapshot_id,
        "sourceFile": source_file,
        "sourceTable": source_table,
        "providerRecordId": record.provider_record_id,
        "recordOccurrenceId": deterministic_uuid(
            "source-occurrence", occurrence_key
        ),
        "recordOrdinal": record.record_ordinal,
        "coordinate": {
            "kind": "byte_range",
            "byteOffset": record.byte_offset,
            "byteLength": record.byte_length,
        },
        "sourceRecordSha256": record.record_hash,
    }


class SourceRecordRetriever:
    """Resolve source-record locators against pinned immutable manifests."""

    def __init__(
        self,
        repository_root: Path,
        snapshot_manifest_path: Path,
    ):
        self.repository_root = repository_root.resolve()
        self.manifest_path = snapshot_manifest_path.resolve()
        self.manifest = json.loads(self.manifest_path.read_text(encoding="utf-8"))
        self._verified_hashes: dict[Path, str] = {}
        self._files_by_name: dict[str, list[dict]] = {}
        for entry in self.manifest["files"]:
            if entry["role"] != "raw_snapshot":
                continue
            name = entry.get("originalFilename") or Path(entry["path"]).name
            self._files_by_name.setdefault(name, []).append(entry)

    def _manifest_entry(self, source_file: str) -> dict:
        matches = self._files_by_name.get(source_file, [])
        if len(matches) != 1:
            raise SourceLocatorError(
                f"source file {source_file!r} has {len(matches)} immutable snapshot entries"
            )
        return matches[0]

    def verify_source_file(self, source_file: str) -> tuple[Path, dict]:
        entry = self._manifest_entry(source_file)
        path = (self.repository_root / entry["path"]).resolve()
        if not path.is_file():
            raise SourceLocatorError(f"missing immutable source file: {entry['path']}")
        if path.stat().st_size != entry["sizeBytes"]:
            raise SourceLocatorError(f"immutable source size mismatch: {entry['path']}")
        cached = self._verified_hashes.get(path)
        if cached is None:
            cached = sha256_file(path)
            self._verified_hashes[path] = cached
        if cached != entry["sha256"]:
            raise SourceLocatorError(f"immutable source hash mismatch: {entry['path']}")
        return path, entry

    def retrieve(self, locator: dict) -> dict:
        if locator.get("sourceSnapshotId") != self.manifest.get("snapshotId"):
            raise SourceLocatorError("locator references a different source snapshot")
        source_file = locator.get("sourceFile")
        if not isinstance(source_file, str):
            raise SourceLocatorError("locator is missing sourceFile")
        path, _ = self.verify_source_file(source_file)
        coordinate = locator.get("coordinate") or {}
        if coordinate.get("kind") != "byte_range":
            raise SourceLocatorError("unsupported source locator coordinate")
        byte_offset = coordinate.get("byteOffset")
        byte_length = coordinate.get("byteLength")
        if (
            not isinstance(byte_offset, int)
            or not isinstance(byte_length, int)
            or byte_offset < 0
            or byte_length < 1
            or byte_offset + byte_length > path.stat().st_size
        ):
            raise SourceLocatorError("source locator byte range is outside the source file")
        with path.open("rb") as source:
            source.seek(byte_offset)
            raw = source.read(byte_length)
        if len(raw) != byte_length:
            raise SourceLocatorError("source locator returned a truncated byte range")
        expected_hash = locator.get("sourceRecordSha256")
        if expected_hash is not None and hashlib.sha256(raw).hexdigest() != expected_hash:
            raise SourceLocatorError("source record content hash mismatch")

        with path.open("r", encoding="utf-8-sig", newline="") as source:
            header = next(csv.reader(source, delimiter="\t", quotechar='"'))
        rows = list(
            csv.reader(
                io.StringIO(raw.decode("utf-8"), newline=""),
                delimiter="\t",
                quotechar='"',
            )
        )
        if len(rows) != 1:
            raise SourceLocatorError("locator byte range is not one logical TSV record")
        raw_fields = rows[0]
        fields = (
            dict(zip(header, raw_fields))
            if len(raw_fields) == len(header)
            else {}
        )
        return {
            "fields": fields,
            "rawFields": raw_fields,
            "byteOffset": byte_offset,
            "byteLength": byte_length,
            "sha256": hashlib.sha256(raw).hexdigest(),
            "malformed": len(raw_fields) != len(header),
        }
