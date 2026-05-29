from __future__ import annotations

import json
import re
from pathlib import Path

from pypdf import PdfReader


ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "数据"
OUTPUT_DIR = ROOT / "outputs" / "admission_2025"
OUTPUT_JSON = OUTPUT_DIR / "admission_2025_by_school.json"

FULL_ROW_RE = re.compile(
    r"^(?P<prefix>.+?)\s+"
    r"(?P<score>\d+(?:\.\d+)?)\s+"
    r"(?P<chinese_math_english>\d+(?:\.\d+)?)\s+"
    r"(?P<math>\d+(?:\.\d+)?)\s+"
    r"(?P<chinese>\d+(?:\.\d+)?)\s+"
    r"(?P<comprehensive>\d+(?:\.\d+)?)(?P<same_score_preferential>是|否)\s+"
    r"(?P<quality_evaluation>\d+(?:\.\d+)?)$"
)

SHORT_ROW_RE = re.compile(
    r"^(?P<prefix>.+?)\s+"
    r"(?P<score>\d+(?:\.\d+)?)\s+"
    r"(?P<same_score_preferential>是|否)$"
)

SKIP_PREFIXES = (
    "2025年",
    "初中学校",
    "末位录取",
    "语数外",
    "录取最低分",
    "(含",
    "是否同",
    "分优待",
    "质评价",
    "上海市教育考试院",
)


def to_number(value: str | None) -> float | None:
    if value in (None, ""):
        return None
    return float(value)


def split_prefix(prefix: str, known_senior_high_names: set[str]) -> tuple[str, str, bool]:
    parts = prefix.split()
    if len(parts) >= 2:
        return "".join(parts[:-1]), parts[-1], True

    for senior_high_name in sorted(known_senior_high_names, key=len, reverse=True):
        if prefix.endswith(senior_high_name) and len(prefix) > len(senior_high_name):
            return prefix[: -len(senior_high_name)], senior_high_name, True

    return prefix, "", False


def iter_pdf_rows(pdf_path: Path):
    pending = ""
    for page in PdfReader(str(pdf_path)).pages:
        text = page.extract_text() or ""
        for raw_line in text.splitlines():
            line = raw_line.strip()
            if not line or any(line.startswith(prefix) for prefix in SKIP_PREFIXES):
                continue

            combined = f"{pending}{line}" if pending else line
            full_match = FULL_ROW_RE.match(combined)
            short_match = SHORT_ROW_RE.match(combined)

            if full_match:
                yield full_match.groupdict(), "full"
                pending = ""
            elif short_match:
                yield short_match.groupdict(), "short"
                pending = ""
            else:
                pending = combined


def collect_known_senior_high_names(pdf_paths: list[Path]) -> set[str]:
    names: set[str] = set()
    for pdf_path in pdf_paths:
        for row, _row_type in iter_pdf_rows(pdf_path):
            parts = row["prefix"].split()
            if len(parts) >= 2:
                names.add(parts[-1])
    return names


def main() -> None:
    pdf_paths = sorted(DATA_DIR.glob("*.pdf"))
    known_senior_high_names = collect_known_senior_high_names(pdf_paths)
    rows = []
    parse_warnings = []

    for pdf_path in pdf_paths:
        district_name = pdf_path.stem.replace("到校", "")
        row_number = 0

        for raw_row, row_type in iter_pdf_rows(pdf_path):
            row_number += 1
            junior_high_name, senior_high_name, split_ok = split_prefix(
                raw_row["prefix"], known_senior_high_names
            )
            if not split_ok:
                parse_warnings.append(
                    {
                        "file": pdf_path.name,
                        "row_number": row_number,
                        "prefix": raw_row["prefix"],
                    }
                )

            rows.append(
                {
                    "year": 2025,
                    "district_name": district_name,
                    "batch_type": "名额分配到校",
                    "junior_high_name": junior_high_name,
                    "school_name": senior_high_name,
                    "score": to_number(raw_row.get("score")),
                    "chinese_math_english": to_number(raw_row.get("chinese_math_english")),
                    "math": to_number(raw_row.get("math")),
                    "chinese": to_number(raw_row.get("chinese")),
                    "comprehensive": to_number(raw_row.get("comprehensive")),
                    "same_score_preferential": raw_row.get("same_score_preferential"),
                    "quality_evaluation": to_number(raw_row.get("quality_evaluation")),
                    "source_file": pdf_path.name,
                    "source_row_type": row_type,
                }
            )

    rows.sort(
        key=lambda row: (
            row["year"],
            row["district_name"],
            row["junior_high_name"],
            row["school_name"],
            -(row["score"] or 0),
        )
    )

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    OUTPUT_JSON.write_text(
        json.dumps(
            {
                "rows": rows,
                "parse_warnings": parse_warnings,
                "district_count": len({row["district_name"] for row in rows}),
                "row_count": len(rows),
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )

    print(f"rows={len(rows)} districts={len({row['district_name'] for row in rows})}")
    print(f"warnings={len(parse_warnings)}")
    print(OUTPUT_JSON)


if __name__ == "__main__":
    main()
