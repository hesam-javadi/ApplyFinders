"""Importing this package registers every adapter in ADAPTERS."""

from . import erasmus_mundus, euraxess, jobsacuk, rss, studyinsweden  # noqa: F401
from .base import ADAPTERS, Adapter, SourceConfig

__all__ = ["ADAPTERS", "Adapter", "SourceConfig"]
