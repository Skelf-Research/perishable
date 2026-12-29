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
- `PerishableServer.start()` returns the HTTP server and a new `stop()` shuts it down cleanly (#20).

### Fixed

- The server starts on Express 5: the `/openai` routes no longer use an unnamed `*` wildcard (#9).
- The proxy passes non-JSON upstream responses (HTML error pages, plain text, audio) through with their real status instead of returning a generic 500 (#13).

### Fixed

- Creating a client during server-side rendering or in Node no longer throws "document is not defined" (#18).

### Fixed

- `listModels()` and `getModel()` no longer fail with "Request with GET/HEAD method cannot have body" (#14).

### Fixed

- The client honours the `expiresAt` returned by `POST /session` instead of assuming a 30-minute session (#15).

### Fixed

- `perishable-proxy --version` reports the real package version instead of a hard-coded `1.0.0` (#11).

[Unreleased]: https://github.com/Skelf-Research/perishable/commits/main
