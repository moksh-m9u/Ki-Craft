"""Tests for config/settings.py: settings that are cleaned up as they are read."""

from config.settings import _https_url


def test_clerk_issuer_gets_its_scheme_and_loses_its_trailing_slash():
    assert _https_url("example.clerk.accounts.dev") == "https://example.clerk.accounts.dev"
    assert _https_url(" https://example.clerk.accounts.dev/ ") == "https://example.clerk.accounts.dev"
    assert _https_url("") == ""
