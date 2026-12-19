import importlib

from .settings import ApiSettings


def __getattr__(name: str):
    if name in ("app", "create_app"):
        mod = importlib.import_module(".app", __name__)
        return getattr(mod, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


__all__ = ["ApiSettings", "app", "create_app"]
