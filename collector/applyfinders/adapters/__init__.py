"""Importing this package registers every adapter in ADAPTERS."""

from . import (  # noqa: F401
    curated,
    erasmus_mundus,
    euraxess,
    jobsacuk,
    rss,
    sitemap_jobposting,
    studyinsweden,
    varbi,
)
from .base import ADAPTERS, Adapter, SourceConfig

__all__ = ["ADAPTERS", "Adapter", "SourceConfig"]
