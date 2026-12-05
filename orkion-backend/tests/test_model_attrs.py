"""Every model attribute the API reads has to exist on the model.

A serialiser once read `appt.store_id`. A booking carries no store — its slot
does — so the attribute did not exist, and the whole appointments list answered
500 the moment it was deployed. Nothing caught it: the suite has no database, so
no test calls that route, and the mistake is invisible to a type checker because
SQLAlchemy builds the columns at import time.

This walks the API modules, finds every `<name>.<attr>` where `<name>` is a
variable the codebase consistently binds to one model, and asserts the attribute
is really on that model. It needs no database and no HTTP call.
"""
from __future__ import annotations

import ast
import pathlib

import pytest
from sqlalchemy import inspect as sa_inspect

from app.models.owner import Customer
from app.models.service import Appointment, WorkshopSlot
from app.models.store import Store
from app.models.vehicle import Vehicle

API_DIR = pathlib.Path(__file__).resolve().parent.parent / "app" / "api"

# The variable names the API uses for exactly one model each.
BOUND = {
    "appt": Appointment,
    "appointment": Appointment,
    "slot": WorkshopSlot,
    "store": Store,
    "vehicle": Vehicle,
    "customer": Customer,
}

# Names that are not model attributes but are legitimately reached through one
# of the variables above: SQLAlchemy's own surface, and the helpers every model
# inherits.
ALLOWED = {
    "metadata",
    "registry",
    "awaitable_attrs",
    "to_dict",
}


def _attrs(model) -> set[str]:
    """Columns, relationships and plain Python attributes of a model class."""
    mapper = sa_inspect(model)
    names = set(mapper.attrs.keys()) | set(mapper.columns.keys())
    names |= {k for k in vars(model) if not k.startswith("__")}
    for base in model.__mro__:
        names |= {k for k in vars(base) if not k.startswith("__")}
    return names


KNOWN = {name: _attrs(model) for name, model in BOUND.items()}


def _offences(path: pathlib.Path) -> list[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    bad: list[str] = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.Attribute) or not isinstance(node.value, ast.Name):
            continue
        var = node.value.id
        if var not in KNOWN:
            continue
        attr = node.attr
        if attr in ALLOWED or attr.startswith("_"):
            continue
        if attr not in KNOWN[var]:
            bad.append(
                f"{path.name}:{node.lineno} reads {var}.{attr}, "
                f"which {BOUND[var].__name__} does not have"
            )
    return bad


@pytest.mark.parametrize(
    "path", sorted(API_DIR.glob("*.py")), ids=lambda p: p.name
)
def test_api_reads_only_real_model_attributes(path: pathlib.Path) -> None:
    offences = _offences(path)
    assert not offences, "\n".join(offences)
