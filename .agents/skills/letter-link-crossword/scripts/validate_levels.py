#!/usr/bin/env python3
"""Validate letter-link crossword level JSON using only the standard library."""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter, deque
from pathlib import Path
from typing import Any

JsonObject = dict[str, Any]


def is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def normalize(text: str) -> str:
    return text.upper()


def valid_word(text: Any) -> bool:
    return isinstance(text, str) and bool(text) and all(char.isalpha() for char in text)


class LevelValidator:
    def __init__(self, source: Path, strict_adjacency: bool) -> None:
        self.source = source
        self.strict_adjacency = strict_adjacency
        self.errors: list[str] = []

    def error(self, level_id: str, location: str, message: str) -> None:
        self.errors.append(f"{self.source}: {level_id} {location}: {message}")

    def validate(self, level: Any, index: int) -> None:
        fallback_id = f"level[{index}]"
        if not isinstance(level, dict):
            self.error(fallback_id, "$", "expected an object")
            return

        level_id = level.get("id") if isinstance(level.get("id"), str) else fallback_id
        if not level.get("id") or not isinstance(level.get("id"), str):
            self.error(fallback_id, "id", "expected a non-empty string")

        rows = level.get("rows")
        columns = level.get("columns")
        if not is_int(rows) or rows <= 0:
            self.error(level_id, "rows", "expected a positive integer")
            rows = None
        if not is_int(columns) or columns <= 0:
            self.error(level_id, "columns", "expected a positive integer")
            columns = None

        letters = level.get("letters")
        if not isinstance(letters, list) or not letters:
            self.error(level_id, "letters", "expected a non-empty array")
            letters = []
        normalized_letters: list[str] = []
        for letter_index, letter in enumerate(letters):
            if not isinstance(letter, str) or len(letter) != 1 or not letter.isalpha():
                self.error(level_id, f"letters[{letter_index}]", "expected one alphabetic character")
            else:
                normalized_letters.append(normalize(letter))
        available = Counter(normalized_letters)

        words = level.get("words")
        if not isinstance(words, list) or not words:
            self.error(level_id, "words", "expected a non-empty array")
            words = []

        bonus_words = level.get("bonusWords", [])
        if not isinstance(bonus_words, list):
            self.error(level_id, "bonusWords", "expected an array")
            bonus_words = []

        rewards = level.get("rewards")
        if not isinstance(rewards, dict):
            self.error(level_id, "rewards", "expected an object")
        else:
            for key in ("target", "bonus", "completion"):
                value = rewards.get(key)
                if not is_int(value) or value < 0:
                    self.error(level_id, f"rewards.{key}", "expected a non-negative integer")

        hint_cost = level.get("hintCost")
        if not is_int(hint_cost) or hint_cost < 0:
            self.error(level_id, "hintCost", "expected a non-negative integer")

        target_texts: dict[str, str] = {}
        word_ids: set[str] = set()
        cells: dict[tuple[int, int], str] = {}
        cell_words: dict[tuple[int, int], set[str]] = {}
        placements: dict[tuple[int, int, str], str] = {}

        for word_index, word in enumerate(words):
            location = f"words[{word_index}]"
            if not isinstance(word, dict):
                self.error(level_id, location, "expected an object")
                continue

            word_id = word.get("id")
            if not isinstance(word_id, str) or not word_id:
                self.error(level_id, f"{location}.id", "expected a non-empty string")
                word_id = f"invalid-{word_index}"
            elif word_id in word_ids:
                self.error(level_id, f"{location}.id", f"duplicate word id {word_id!r}")
            word_ids.add(word_id)

            text = word.get("text")
            if not valid_word(text):
                self.error(level_id, f"{location}.text", "expected one or more alphabetic characters")
                continue
            text = normalize(text)
            self.check_constructible(level_id, location, text, available)
            if text in target_texts:
                self.error(level_id, f"{location}.text", f"duplicate target word {text!r}")
            target_texts[text] = word_id

            row = word.get("row")
            column = word.get("column")
            direction = word.get("direction")
            valid_placement = True
            if not is_int(row) or row < 0:
                self.error(level_id, f"{location}.row", "expected a non-negative integer")
                valid_placement = False
            if not is_int(column) or column < 0:
                self.error(level_id, f"{location}.column", "expected a non-negative integer")
                valid_placement = False
            if direction not in ("across", "down"):
                self.error(level_id, f"{location}.direction", "expected 'across' or 'down'")
                valid_placement = False
            if not valid_placement:
                continue

            placement_key = (row, column, direction)
            if placement_key in placements:
                self.error(level_id, location, f"same start and direction as {placements[placement_key]!r}")
            placements[placement_key] = word_id

            for char_index, char in enumerate(text):
                cell_row = row + (char_index if direction == "down" else 0)
                cell_column = column + (char_index if direction == "across" else 0)
                cell = (cell_row, cell_column)
                if rows is not None and cell_row >= rows or columns is not None and cell_column >= columns:
                    self.error(level_id, location, f"cell {cell} is outside the board")
                    continue
                if cell in cells and cells[cell] != char:
                    self.error(level_id, location, f"cell {cell} has {cells[cell]!r}, cannot place {char!r}")
                    continue
                cells[cell] = char
                cell_words.setdefault(cell, set()).add(word_id)

        normalized_bonus: set[str] = set()
        for bonus_index, text in enumerate(bonus_words):
            location = f"bonusWords[{bonus_index}]"
            if not valid_word(text):
                self.error(level_id, location, "expected one or more alphabetic characters")
                continue
            text = normalize(text)
            self.check_constructible(level_id, location, text, available)
            if text in target_texts:
                self.error(level_id, location, f"bonus word {text!r} is also a target")
            if text in normalized_bonus:
                self.error(level_id, location, f"duplicate bonus word {text!r}")
            normalized_bonus.add(text)

        self.check_connectivity(level_id, words, cell_words)
        if self.strict_adjacency:
            self.check_adjacency(level_id, words, cells)

    def check_constructible(self, level_id: str, location: str, text: str, available: Counter[str]) -> None:
        missing = Counter(text) - available
        if missing:
            self.error(level_id, location, f"cannot construct {text!r}; missing {dict(missing)}")

    def check_connectivity(
        self,
        level_id: str,
        words: list[Any],
        cell_words: dict[tuple[int, int], set[str]],
    ) -> None:
        ids = [word.get("id") for word in words if isinstance(word, dict) and isinstance(word.get("id"), str)]
        if len(ids) <= 1:
            return
        adjacency = {word_id: set() for word_id in ids}
        for overlapping_ids in cell_words.values():
            for word_id in overlapping_ids:
                if word_id in adjacency:
                    adjacency[word_id].update(other for other in overlapping_ids if other in adjacency)
        visited: set[str] = set()
        queue = deque([ids[0]])
        while queue:
            current = queue.popleft()
            if current in visited:
                continue
            visited.add(current)
            queue.extend(adjacency.get(current, set()) - visited)
        unreachable = set(ids) - visited
        if unreachable:
            self.error(level_id, "words", f"disconnected words: {sorted(unreachable)}")

    def check_adjacency(
        self,
        level_id: str,
        words: list[Any],
        cells: dict[tuple[int, int], str],
    ) -> None:
        declared: dict[tuple[str, int, int], tuple[str, int]] = {}
        for word in words:
            if not isinstance(word, dict) or not valid_word(word.get("text")):
                continue
            if word.get("direction") not in ("across", "down"):
                continue
            row, column = word.get("row"), word.get("column")
            if is_int(row) and is_int(column):
                declared[(word["direction"], row, column)] = (word["id"], len(normalize(word["text"])))

        for direction in ("across", "down"):
            delta = (0, 1) if direction == "across" else (1, 0)
            for start in sorted(cells):
                before = (start[0] - delta[0], start[1] - delta[1])
                if before in cells:
                    continue
                run: list[tuple[int, int]] = []
                current = start
                while current in cells:
                    run.append(current)
                    current = (current[0] + delta[0], current[1] + delta[1])
                if len(run) <= 1:
                    continue
                placement = declared.get((direction, start[0], start[1]))
                if placement is None or placement[1] != len(run):
                    self.error(level_id, "words", f"undeclared or partial {direction} run at {start}, length {len(run)}")


def load_levels(document: Any) -> list[Any]:
    return document if isinstance(document, list) else [document]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths", nargs="+", type=Path, help="JSON level file or array of levels")
    parser.add_argument("--strict-adjacency", action="store_true", help="reject undeclared or partial word runs")
    args = parser.parse_args()

    errors: list[str] = []
    level_count = 0
    for path in args.paths:
        try:
            with path.open(encoding="utf-8") as handle:
                document = json.load(handle)
        except (OSError, json.JSONDecodeError) as error:
            errors.append(f"{path}: {error}")
            continue
        levels = load_levels(document)
        level_count += len(levels)
        validator = LevelValidator(path, args.strict_adjacency)
        for index, level in enumerate(levels):
            validator.validate(level, index)
        errors.extend(validator.errors)

    if errors:
        print(f"Validation failed with {len(errors)} error(s):", file=sys.stderr)
        for error in errors:
            print(f"- {error}", file=sys.stderr)
        return 1
    print(f"Validated {level_count} level(s) across {len(args.paths)} file(s): OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
