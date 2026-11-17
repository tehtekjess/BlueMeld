"""Run the project's static checks and tests like the CI pipeline does.

    python scripts/check.py --list      what can run
    python scripts/check.py             everything (the default profile)
    python scripts/check.py quick       the fast local loop

Needs Python 3.11 or later and nothing else; the steps themselves use the backend's virtual
environment and the frontend's node_modules. The steps are defined in check.toml.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from pipeline.cli import main  # pylint: disable=wrong-import-position  # needs the path above

if __name__ == "__main__":
    sys.exit(main())
