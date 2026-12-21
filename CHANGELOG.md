# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Proxy that lets frontends call OpenAI or any OpenAI-compatible API (Anthropic, OpenRouter, Ollama) without exposing the API key.
- Bot protection with browser fingerprinting and entropy collection.
- Per-client rate limiting and JWT sessions with automatic expiry.
- `perishable-proxy` CLI, config file support, server SDK and browser client with TypeScript types.
- Documentation site under `documentation/`.
- MIT `LICENSE` file (the README already stated MIT).

[Unreleased]: https://github.com/Skelf-Research/perishable/commits/main
