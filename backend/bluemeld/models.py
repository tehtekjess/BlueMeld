"""Every module's tables, registered on one `MetaData`.

A module's tables exist on `Base.metadata` once its `models` module is imported. Code that needs
the whole schema (the migrations, the organization export, the schema test) imports this module
and reads `METADATA`, so no table is missed.
"""

from __future__ import annotations

from types import ModuleType
from typing import Final

from sqlalchemy import MetaData

from .actions import models as actions_models
from .agents import models as agents_models
from .boards import models as boards_models
from .bulletins import models as bulletins_models
from .cop import models as cop_models
from .core import models as core_models
from .db import Base
from .environment import models as environment_models
from .firstrun import models as firstrun_models
from .integrations import models as integrations_models
from .linkchart import models as linkchart_models
from .observables import models as observables_models
from .plan import models as plan_models
from .plan import row_models as plan_row_models
from .reports import models as reports_models
from .requirements import models as requirements_models
from .ttp import models as ttp_models

# The modules whose tables make up the schema; a new module with tables is added here.
MODEL_MODULES: Final[tuple[ModuleType, ...]] = (
    actions_models,
    agents_models,
    boards_models,
    bulletins_models,
    cop_models,
    core_models,
    environment_models,
    firstrun_models,
    integrations_models,
    linkchart_models,
    observables_models,
    plan_models,
    plan_row_models,
    reports_models,
    requirements_models,
    ttp_models,
)

METADATA: Final[MetaData] = Base.metadata
