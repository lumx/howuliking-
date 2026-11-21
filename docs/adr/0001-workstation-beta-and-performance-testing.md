# 0001 — Workstation beta hosting and performance testing

**Status** Accepted · **Date** 2026-11-21

## Context

Earlier local tests showed that stalled photo uploads can affect unrelated API requests when workers hold database connections. The background upload flow releases those connections before calling storage or moderation. We need repeatable tests for that behavior, vote contention, and the capacity of each part of the stack before expanding the beta.

## Decision

- Run the backend and its dependencies in Docker on the Ryzen 9 5950X workstation with 64 GB RAM and an RTX 3090. Run Nginx in front of two Spring Boot instances. Put PgDog between Spring and PostgreSQL, with one primary and one streaming read replica. Run Kratos, S3-compatible storage, and OpenModerate alongside them. Run Flyway against the primary directly. Keep authorization, live results, and read-after-write requests on the primary. Exercise replica routing with reads that can tolerate lag.
- Use the MacBook for signed smoke tests, load generation over wired LAN, and profile analysis. Record JVM profiles on the workstation. Keep performance tests in a separate Docker project with synthetic accounts and dedicated volumes and credentials. Beta and benchmark activity share the workstation's resources, so schedule heavy runs outside tester sessions.
- Run the same mixed workload with real CPU OpenModerate and with a fast private moderation fixture that accepts synthetic JPEGs. Both runs exercise signed uploads, storage, the worker queue, and publication. Run a separate API-only control to measure voting and reads without upload work. If CPU inference limits throughput, measure GPU-backed moderation as a separate variant.
- For the invite-only beta, expose public HTTPS API and Kratos hostnames through a named Cloudflare Tunnel on the Free plan. Keep internal services private and use real moderation for tester uploads. Move to Hetzner before opening the public beta. Keep the API and auth hostnames stable across the move. [Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/)

## Consequences

Running the client on a separate machine keeps load generation out of the server's CPU and memory budget. The workstation can validate multi-instance behavior and replica routing, and both PostgreSQL nodes still share a failure domain. Repeat a representative run with the intended Hetzner resource limits and verify its network, storage, and recovery behavior before public rollout.

The [workstation benchmark runbook](../runbooks/workstation-benchmarks.md) covers setup, workloads, diagnostics, and the evidence to keep.

[ADR 0003](0003-privacy-and-gdpr.md) records the telemetry configuration, local verification and public beta checks. Local fixtures exercised eight stalled photo workers, multi-instance scraping, request-to-trace correlation and alert delivery. The wired workstation and Hetzner runs still need to measure vote and Activity p95, correlate photo reservations with storage and worker attempts, and verify alert delivery and memory limits under the mixed workload.
