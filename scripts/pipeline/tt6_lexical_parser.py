#!/usr/bin/env python3
"""Source-neutral lexical Newick parser.

This module intentionally retains lexical source values separately from parsed
numeric conveniences. It does not allocate identities or interpret branches.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable, Iterator, Optional


class LexicalParseError(ValueError):
    """Raised when Newick input cannot be parsed without losing source syntax."""


@dataclass(frozen=True)
class LexicalComment:
    text: str
    position: int


@dataclass(frozen=True)
class LexicalNode:
    path: tuple[int, ...]
    path_text: str
    node_type: str
    label: Optional[str] = None
    label_raw: Optional[str] = None
    parent_path: Optional[tuple[int, ...]] = None
    children: tuple[tuple[int, ...], ...] = ()
    incoming_branch_raw: Optional[str] = None
    incoming_branch_value: Optional[float] = None
    comments: tuple[LexicalComment, ...] = ()


@dataclass(frozen=True)
class LexicalEdge:
    parent_path: tuple[int, ...]
    child_path: tuple[int, ...]
    child_order: int
    branch_raw: Optional[str]
    branch_value: Optional[float]
    comments: tuple[LexicalComment, ...] = ()


@dataclass
class LexicalParseResult:
    root: LexicalNode
    nodes: dict[tuple[int, ...], LexicalNode]
    edges: tuple[LexicalEdge, ...]
    comments: tuple[LexicalComment, ...] = ()

    @property
    def root_path(self) -> tuple[int, ...]:
        return self.root.path

    @property
    def terminal_count(self) -> int:
        return sum(node.node_type == "terminal" for node in self.nodes.values())

    @property
    def internal_count(self) -> int:
        return sum(node.node_type == "internal" for node in self.nodes.values())

    @property
    def node_count(self) -> int:
        return len(self.nodes)

    @property
    def edge_count(self) -> int:
        return len(self.edges)

    def terminals(self) -> Iterator[LexicalNode]:
        return (node for node in self.nodes.values() if node.node_type == "terminal")

    def internals(self) -> Iterator[LexicalNode]:
        return (node for node in self.nodes.values() if node.node_type == "internal")


_BRANCH_RE = re.compile(
    r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?"
)


def _path_text(path: tuple[int, ...]) -> str:
    if not path:
        return "root"
    return "root" + "".join(f"/{index}" for index in path)


class _LexicalNewickParser:
    def __init__(self, text: str) -> None:
        self.text = text
        self.position = 0
        self.nodes: dict[tuple[int, ...], LexicalNode] = {}
        self.edges: list[LexicalEdge] = []
        self.comments: list[LexicalComment] = []

    def error(self, message: str) -> LexicalParseError:
        excerpt = self.text[max(0, self.position - 24):self.position + 24]
        return LexicalParseError(
            f"{message} at character {self.position}; near {excerpt!r}"
        )

    def eof(self) -> bool:
        return self.position >= len(self.text)

    def skip_trivia(self) -> tuple[LexicalComment, ...]:
        found: list[LexicalComment] = []
        while True:
            while not self.eof() and self.text[self.position].isspace():
                self.position += 1
            if self.eof() or self.text[self.position] != "[":
                break
            comment_start = self.position
            depth = 0
            while not self.eof():
                char = self.text[self.position]
                if char == "[":
                    depth += 1
                elif char == "]":
                    depth -= 1
                    if depth == 0:
                        self.position += 1
                        break
                self.position += 1
            else:
                raise self.error("unterminated square-bracket comment")
            comment = LexicalComment(
                text=self.text[comment_start:self.position],
                position=comment_start,
            )
            found.append(comment)
            self.comments.append(comment)
        return tuple(found)

    def parse(self) -> LexicalParseResult:
        leading_comments = self.skip_trivia()
        if self.eof():
            raise LexicalParseError("Newick input is empty")

        root_comments: list[LexicalComment] = list(leading_comments)
        root, root_branch_raw, root_branch_value = self._parse_subtree(
            (),
            None,
            root_comments,
        )

        trailing_comments = self.skip_trivia()
        root_comments.extend(root.comments)
        root_comments.extend(trailing_comments)
        if self.eof():
            raise LexicalParseError("missing terminating semicolon")
        if self.text[self.position] != ";":
            raise self.error("expected terminating semicolon")
        self.position += 1

        trailing_comments = self.skip_trivia()
        if not self.eof():
            raise self.error("unexpected content after terminating semicolon")

        root = LexicalNode(
            path=root.path,
            path_text=root.path_text,
            node_type=root.node_type,
            label=root.label,
            label_raw=root.label_raw,
            parent_path=None,
            children=root.children,
            incoming_branch_raw=root_branch_raw,
            incoming_branch_value=root_branch_value,
            comments=tuple(dict.fromkeys(root_comments)),
        )
        self.nodes[()] = root

        return LexicalParseResult(
            root=root,
            nodes=self.nodes,
            edges=tuple(self.edges),
            comments=tuple(self.comments),
        )

    def _parse_subtree(
        self,
        path: tuple[int, ...],
        parent_path: Optional[tuple[int, ...]],
        initial_comments: list[LexicalComment],
    ) -> tuple[LexicalNode, Optional[str], Optional[float]]:
        node_comments = list(initial_comments)
        node_comments.extend(self.skip_trivia())

        if self.eof():
            raise self.error("expected a node")

        child_paths: list[tuple[int, ...]] = []

        if self.text[self.position] == "(":
            self.position += 1
            child_comments = list(self.skip_trivia())
            if self.eof():
                raise self.error("expected a child node")
            if self.text[self.position] in ",)":
                raise self.error("empty child list is not supported")

            child_order = 0
            while True:
                child_path = path + (child_order,)
                child_comments.extend(self.skip_trivia())
                child, branch_raw, branch_value = self._parse_subtree(
                    child_path,
                    path,
                    child_comments,
                )
                child_comments = []
                child_paths.append(child_path)
                self.nodes[child_path] = child

                edge_comments = list(child.comments)
                edge_comments.extend(child_comments)
                self.edges.append(
                    LexicalEdge(
                        parent_path=path,
                        child_path=child_path,
                        child_order=child_order,
                        branch_raw=branch_raw,
                        branch_value=branch_value,
                        comments=tuple(dict.fromkeys(edge_comments)),
                    )
                )

                node_comments.extend(self.skip_trivia())
                if self.eof():
                    raise self.error("unterminated child list")
                char = self.text[self.position]
                if char == ",":
                    self.position += 1
                    child_order += 1
                    child_comments = []
                    continue
                if char == ")":
                    self.position += 1
                    break
                raise self.error("expected ',' or ')' after child node")

            node_comments.extend(self.skip_trivia())
            node_type = "internal"
        else:
            if self.text[self.position] in ",);":
                raise self.error("missing terminal label")
            label, label_raw = self._parse_label()
            node_comments.extend(self.skip_trivia())
            child_paths = []
            node_type = "terminal"
            label_available = (label, label_raw)

        label = None
        label_raw = None
        if node_type == "internal":
            if not self.eof() and self.text[self.position] not in ",):;[":
                label, label_raw = self._parse_label()
                node_comments.extend(self.skip_trivia())
        else:
            label, label_raw = label_available

        branch_raw: Optional[str] = None
        branch_value: Optional[float] = None
        node_comments.extend(self.skip_trivia())
        if not self.eof() and self.text[self.position] == ":":
            self.position += 1
            node_comments.extend(self.skip_trivia())
            if self.eof():
                raise self.error("missing branch-length token after ':'")
            if self.text[self.position] in ",);":
                raise self.error("missing branch-length token after ':'")
            start = self.position
            while not self.eof():
                char = self.text[self.position]
                if char.isspace() or char in ",);[":
                    break
                self.position += 1
            branch_raw = self.text[start:self.position]
            if not branch_raw:
                raise self.error("missing branch-length token after ':'")
            if not _BRANCH_RE.fullmatch(branch_raw):
                raise LexicalParseError(
                    f"unsupported branch-length token {branch_raw!r} "
                    f"at character {start}"
                )
            try:
                branch_value = float(branch_raw)
            except ValueError:
                raise LexicalParseError(
                    f"branch-length token {branch_raw!r} cannot be parsed numerically "
                    f"at character {start}"
                )
            if not math.isfinite(branch_value):
                raise LexicalParseError(
                    f"branch-length token {branch_raw!r} is not finite "
                    f"at character {start}"
                )
            node_comments.extend(self.skip_trivia())

        node_comments.extend(self.skip_trivia())
        node = LexicalNode(
            path=path,
            path_text=_path_text(path),
            node_type=node_type,
            label=label,
            label_raw=label_raw,
            parent_path=parent_path,
            children=tuple(child_paths),
            incoming_branch_raw=branch_raw,
            incoming_branch_value=branch_value,
            comments=tuple(dict.fromkeys(node_comments)),
        )
        if path:
            self.nodes[path] = node
        return node, branch_raw, branch_value

    def _parse_label(self) -> tuple[str, str]:
        if self.eof():
            raise self.error("missing label")

        if self.text[self.position] in "'\"":
            quote = self.text[self.position]
            start = self.position
            self.position += 1
            value: list[str] = []

            while not self.eof():
                char = self.text[self.position]
                if char == quote:
                    if self.position + 1 < len(self.text) and self.text[self.position + 1] == quote:
                        value.append(quote)
                        self.position += 2
                        continue
                    self.position += 1
                    raw = self.text[start:self.position]
                    return "".join(value), raw
                if char == "\\":
                    if self.position + 1 >= len(self.text):
                        raise self.error("unterminated quoted label escape")
                    escaped = self.text[self.position + 1]
                    value.append(escaped)
                    self.position += 2
                    continue
                value.append(char)
                self.position += 1

            raise self.error("unterminated quoted label")

        start = self.position
        while not self.eof():
            char = self.text[self.position]
            if char.isspace() or char in ",():;[]":
                break
            self.position += 1
        if self.position == start:
            raise self.error("missing unquoted label")
        raw = self.text[start:self.position]
        return raw, raw


def parse_newick(text: str) -> LexicalParseResult:
    if not isinstance(text, str):
        raise TypeError("Newick text must be a string")
    return _LexicalNewickParser(text).parse()


def parse_newick_file(path: str | Path) -> LexicalParseResult:
    source_path = Path(path)
    text = source_path.read_text(encoding="utf-8")
    return parse_newick(text)
