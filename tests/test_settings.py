"""Tests for config/settings.py: the LangSmith tracing switch and choice settings such as the search type."""

import importlib

import pytest
from langsmith import utils

import config.settings


@pytest.fixture
def reload_settings(monkeypatch):
    """Reload settings under a test environment; restore everything afterwards."""
    monkeypatch.setenv("LANGSMITH_TRACING_V2", "unset-by-test")  # restored at teardown

    def run(**env: str | None):
        for name in ("LANGSMITH_TRACING", "LANGCHAIN_TRACING_V2"):
            if env.get(name) is None:
                monkeypatch.delenv(name, raising=False)
            else:
                monkeypatch.setenv(name, env[name])
        # load_dotenv never overrides a variable already set, but a deleted one
        # would be filled from .env, so stop it reading the file.
        monkeypatch.setattr("dotenv.load_dotenv", lambda *a, **k: False)
        utils.get_env_var.cache_clear()
        return importlib.reload(config.settings)

    yield run
    utils.get_env_var.cache_clear()
    monkeypatch.undo()
    importlib.reload(config.settings)
    utils.get_env_var.cache_clear()


def _langsmith_enabled() -> bool:
    utils.get_env_var.cache_clear()
    return utils.tracing_is_enabled({"enabled": None}) is True


def test_langsmith_tracing_false_beats_legacy_true(reload_settings, monkeypatch):
    monkeypatch.setattr("langsmith.run_helpers.get_current_run_tree", lambda: None)
    settings = reload_settings(LANGSMITH_TRACING="false", LANGCHAIN_TRACING_V2="true")
    assert settings.LANGSMITH_TRACING is False
    assert not _langsmith_enabled()


def test_legacy_flag_alone_still_enables(reload_settings):
    settings = reload_settings(LANGCHAIN_TRACING_V2="true")
    assert settings.LANGSMITH_TRACING is True


def test_tracing_is_off_when_nothing_is_set(reload_settings):
    settings = reload_settings()
    assert settings.LANGSMITH_TRACING is False


def test_env_choice_reads_an_allowed_value(monkeypatch):
    monkeypatch.setenv("RETRIEVAL_SEARCH_TYPE", "similarity")
    assert config.settings._env_choice("RETRIEVAL_SEARCH_TYPE", "mmr", ("similarity", "mmr")) == "similarity"


def test_env_choice_falls_back_to_the_default(monkeypatch):
    monkeypatch.delenv("RETRIEVAL_SEARCH_TYPE", raising=False)
    assert config.settings._env_choice("RETRIEVAL_SEARCH_TYPE", "mmr", ("similarity", "mmr")) == "mmr"


def test_env_choice_names_the_allowed_values(monkeypatch):
    monkeypatch.setenv("RETRIEVAL_SEARCH_TYPE", "MMR")
    with pytest.raises(ValueError, match="'MMR' is not one of: similarity, mmr"):
        config.settings._env_choice("RETRIEVAL_SEARCH_TYPE", "mmr", ("similarity", "mmr"))
