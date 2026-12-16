"""Importing this package registers every adapter in ADAPTERS."""

from . import euraxess, jobsacuk, rss  # noqa: F401
from .base import ADAPTERS, Adapter, SourceConfig

__all__ = ["ADAPTERS", "Adapter", "SourceConfig"]
