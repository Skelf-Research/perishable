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

### Security

- Session IDs and generated JWT secrets come from the OS CSPRNG (`crypto.randomBytes`) instead of `Math.random`.
- The JWT secret is read from `sessionOptions.jwtSecret` or the new `PERISHABLE_JWT_SECRET` environment variable. If neither is set, a random secret is generated per process with a warning. The secret is no longer printed at startup, and tokens are signed and verified with HS256 only.
- CORS: `allowedOrigins` now defaults to `[]`. Only listed origins are echoed back (with credentials). `'*'` allows any origin without credentials. Unlisted origins get no CORS headers. `enableCORS: false` now disables CORS headers.
- Request signatures are HMAC-SHA256 over method, path, timestamp and body, keyed by a per-session `signingKey` returned from `POST /session`. Client and server compute them the same way, and the server rejects timestamps more than 5 minutes off. The new `securityOptions.requireRequestSignature` option rejects unsigned `/openai` requests.

[Unreleased]: https://github.com/Skelf-Research/perishable/commits/main
