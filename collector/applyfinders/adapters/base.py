from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from typing import Any, Protocol

from ..models import Posting


class TextFetcher(Protocol):
    def get_text(self, url: str) -> str: ...


@dataclass
class SourceConfig:
    """One entry of sources.yaml."""

    id: str
    adapter: str
    params: dict[str, Any] = field(default_factory=dict)
    # Defaults applied to every posting from this source when the item itself
    # doesn't say (e.g. a single university's feed: institution and country).
    defaults: dict[str, Any] = field(default_factory=dict)
    enabled: bool = True


class Adapter(ABC):
    """Turns one source into Postings.

    Adapters only extract what the source says. Country normalization, level and
    field classification and fingerprints are done afterwards by the pipeline,
    the same way for every source.
    """

    def __init__(self, source: SourceConfig, fetcher: TextFetcher):
        self.source = source
        self.fetcher = fetcher

    @abstractmethod
    def fetch(self, known: Callable[[str], bool]) -> Iterator[Posting]:
        """Yield postings, newest first where the source allows it.

        `known(external_id)` tells whether an item was already seen in an
        earlier run, so paginated adapters can stop early.
        """


ADAPTERS: dict[str, type[Adapter]] = {}


def register(name: str) -> Callable[[type[Adapter]], type[Adapter]]:
    def deco(cls: type[Adapter]) -> type[Adapter]:
        ADAPTERS[name] = cls
        return cls

    return deco
