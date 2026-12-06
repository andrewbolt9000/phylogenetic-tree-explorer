#!/usr/bin/env python3
"""Small dependency-free validator for the taxonomy schema subset used by prototypes."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any


class SchemaValidationError(ValueError):
    """Raised when a record does not conform to its JSON schema."""


class SchemaValidator:
    def __init__(self, schema_path: Path, *, schema: dict | None = None):
        self.schema_path = schema_path.resolve()
        self.schema = (
            schema
            if schema is not None
            else json.loads(self.schema_path.read_text(encoding="utf-8"))
        )
        self._reference_cache: dict[Path, dict] = {}

    def validate(self, value: Any, *, record_label: str = "record") -> None:
        errors: list[str] = []
        self._validate(value, self.schema, self.schema_path, "", errors)
        if errors:
            details = "\n".join(f"- {item}" for item in errors[:20])
            raise SchemaValidationError(
                f"{record_label} failed schema validation:\n{details}"
            )

    def _resolve_reference(self, reference: str, base_path: Path) -> tuple[dict, Path]:
        if reference.startswith("#/"):
            target: Any = self.schema
            for part in reference[2:].split("/"):
                target = target[part.replace("~1", "/").replace("~0", "~")]
            return target, base_path
        reference_path = (base_path.parent / reference).resolve()
        if reference_path not in self._reference_cache:
            self._reference_cache[reference_path] = json.loads(
                reference_path.read_text(encoding="utf-8")
            )
        return self._reference_cache[reference_path], reference_path

    def _validate(
        self,
        value: Any,
        schema: dict,
        schema_path: Path,
        path: str,
        errors: list[str],
    ) -> None:
        reference = schema.get("$ref")
        if reference:
            target, target_path = self._resolve_reference(reference, schema_path)
            self._validate(value, target, target_path, path, errors)
            return
        if "oneOf" in schema:
            branch_errors: list[list[str]] = []
            valid_branches = 0
            for branch in schema["oneOf"]:
                candidate_errors: list[str] = []
                self._validate(value, branch, schema_path, path, candidate_errors)
                if not candidate_errors:
                    valid_branches += 1
                branch_errors.append(candidate_errors)
            if valid_branches != 1:
                errors.append(
                    f"{path or '<root>'}: expected exactly one oneOf branch; "
                    f"matched {valid_branches}"
                )
            return

        expected_types = schema.get("type")
        if expected_types is not None:
            if not isinstance(expected_types, list):
                expected_types = [expected_types]
            if not any(self._is_type(value, expected) for expected in expected_types):
                errors.append(
                    f"{path or '<root>'}: expected {expected_types}, "
                    f"got {type(value).__name__}"
                )
                return

        if "const" in schema and value != schema["const"]:
            errors.append(f"{path}: expected constant {schema['const']!r}")
        if "enum" in schema and value not in schema["enum"]:
            errors.append(f"{path}: unexpected value {value!r}")
        if isinstance(value, str):
            minimum = schema.get("minLength")
            if minimum is not None and len(value) < minimum:
                errors.append(f"{path}: string is shorter than {minimum}")
            pattern = schema.get("pattern")
            if pattern is not None and re.search(pattern, value) is None:
                errors.append(f"{path}: value {value!r} does not match {pattern!r}")
        if isinstance(value, int) and not isinstance(value, bool):
            minimum = schema.get("minimum")
            if minimum is not None and value < minimum:
                errors.append(f"{path}: value {value} is below {minimum}")
        if isinstance(value, list):
            minimum = schema.get("minItems")
            if minimum is not None and len(value) < minimum:
                errors.append(f"{path}: list has fewer than {minimum} items")
            item_schema = schema.get("items")
            if item_schema:
                for index, item in enumerate(value):
                    self._validate(
                        item,
                        item_schema,
                        schema_path,
                        f"{path}[{index}]",
                        errors,
                    )
        if isinstance(value, dict):
            required = schema.get("required", [])
            for key in required:
                if key not in value:
                    errors.append(f"{path or '<root>'}: missing required key {key!r}")
            properties = schema.get("properties", {})
            for key, child in value.items():
                child_path = f"{path}.{key}" if path else key
                child_schema = properties.get(key)
                if child_schema is not None:
                    self._validate(
                        child, child_schema, schema_path, child_path, errors
                    )
                elif schema.get("additionalProperties") is False:
                    errors.append(f"{child_path}: unexpected property")

    @staticmethod
    def _is_type(value: Any, expected: str) -> bool:
        if expected == "null":
            return value is None
        if expected == "object":
            return isinstance(value, dict)
        if expected == "array":
            return isinstance(value, list)
        if expected == "integer":
            return isinstance(value, int) and not isinstance(value, bool)
        if expected == "number":
            return isinstance(value, (int, float)) and not isinstance(value, bool)
        if expected == "string":
            return isinstance(value, str)
        if expected == "boolean":
            return isinstance(value, bool)
        return True


def item_schema(schema_path: Path, collection: str) -> dict:
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    item = schema["properties"][collection]["items"]
    return {
        "$schema": schema.get("$schema"),
        "definitions": schema.get("definitions", {}),
        **item,
    }


def definition_schema(schema_path: Path, definition: str) -> dict:
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    return {
        "$schema": schema.get("$schema"),
        "definitions": schema.get("definitions", {}),
        **schema["definitions"][definition],
    }


def validate_with_item_schema(
    value: Any,
    schema_path: Path,
    collection: str,
    *,
    record_label: str,
) -> None:
    SchemaValidator(
        schema_path,
        schema=item_schema(schema_path, collection),
    ).validate(value, record_label=record_label)
