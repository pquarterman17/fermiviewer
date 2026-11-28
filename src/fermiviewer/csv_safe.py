"""CSV formula-injection guard for exported text cells (OWASP rule).

Ported from quantized ``csv_safe.py``. Exported CSVs carry labels, units and
names read from imported files, which are untrusted. A spreadsheet treats a
cell that starts with ``=``, ``+``, ``-`` or ``@`` (or tab / CR, which some
apps strip first) as a formula, so a label like ``=HYPERLINK("http://x","y")``
would turn live on open. The OWASP fix: prefix such a TEXT cell with ``'``.

Numeric cells never come through here, and a numeric literal that does (a
header like ``-1.5``) is left alone so negative numbers stay numbers.
``with_excel_bom`` is the HTTP-download counterpart: Excel on Windows reads a
BOM-less CSV in the ANSI code page, so non-ASCII text arrives garbled.
Pure stdlib; the frontend twin is ``frontend/src/lib/csvCell.ts``.
"""

from __future__ import annotations

import re

__all__ = ["neutralize_formula", "with_excel_bom"]

_BOM = b"\xef\xbb\xbf"

_TRIGGERS = ("=", "+", "-", "@", "\t", "\r")
_NUMBER = re.compile(r"[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?")


def neutralize_formula(text: str) -> str:
    """``text`` with a leading ``'`` when it would start a spreadsheet formula."""
    if text.startswith(_TRIGGERS) and _NUMBER.fullmatch(text) is None:
        return "'" + text
    return text


def with_excel_bom(data: bytes) -> bytes:
    """UTF-8 CSV ``data`` with a BOM in front when it holds a non-ASCII byte.

    Excel on Windows decodes a BOM-less CSV with the ANSI code page, so
    Å / ⁻¹ / µ arrive garbled; the BOM makes it read UTF-8. ASCII-only data
    stays byte-identical (no BOM) and a BOM already present is not doubled.
    Apply it to the bytes of an HTTP download only; CLI/script file output is
    deliberately left BOM-free.
    """
    if data.startswith(_BOM) or data.isascii():
        return data
    return _BOM + data
