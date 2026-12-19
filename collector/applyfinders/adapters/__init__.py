"""Importing this package registers every adapter in ADAPTERS."""

from . import (  # noqa: F401
    curated,
    daad,
    erasmus_mundus,
    euraxess,
    jobsacuk,
    rss,
    scholars4dev,
    sitemap_jobposting,
    studyinsweden,
    varbi,
    wp_scholarships,
)
from .base import ADAPTERS, Adapter, SourceConfig

__all__ = ["ADAPTERS", "Adapter", "SourceConfig"]
