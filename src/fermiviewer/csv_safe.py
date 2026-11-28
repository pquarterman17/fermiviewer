"""CSV formula-injection guard for exported text cells (OWASP rule).

Ported from quantized ``csv_safe.py``. Exported CSVs carry labels, units and
names read from imported files, which are untrusted. A spreadsheet treats a
cell that starts with ``=``, ``+``, ``-`` or ``@`` (or tab / CR, which some
apps strip first) as a formula, so a label like ``=HYPERLINK("http://x","y")``
would turn live on open. The OWASP fix: prefix such a TEXT cell with ``'``.

Numeric cells never come through here, and a numeric literal that does (a
header like ``-1.5``) is left alone so negative numbers stay numbers.
Pure stdlib; the frontend twin is ``frontend/src/lib/csvCell.ts``.
"""

from __future__ import annotations

import re

__all__ = ["neutralize_formula"]

_TRIGGERS = ("=", "+", "-", "@", "\t", "\r")
_NUMBER = re.compile(r"[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?")


def neutralize_formula(text: str) -> str:
    """``text`` with a leading ``'`` when it would start a spreadsheet formula."""
    if text.startswith(_TRIGGERS) and _NUMBER.fullmatch(text) is None:
        return "'" + text
    return text
