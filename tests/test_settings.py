"""Tests for config/settings.py: choice settings such as the search type."""

import pytest

import config.settings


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


def test_clerk_issuer_gets_its_scheme_and_loses_its_trailing_slash():
    from config.settings import _https_url

    assert _https_url("example.clerk.accounts.dev") == "https://example.clerk.accounts.dev"
    assert _https_url(" https://example.clerk.accounts.dev/ ") == "https://example.clerk.accounts.dev"
    assert _https_url("") == ""
