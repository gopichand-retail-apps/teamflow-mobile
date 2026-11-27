# ADR 001 · Standalone TeamFlow for TF-01

**Date** November 24, 2026  
**Status** Implemented within the approved V3 standalone scope.

The local client targets Android and iOS using Expo and React Native. It reaches a small TypeScript REST API over private loopback during development. Dedicated PostgreSQL gives multiple sessions a shared durable store, explicit locking, tenant-qualified references and database constraints. The local role and API are independent of other Retail Apps.

An embedded-only device store would be simpler to install. It could only verify a single device as authority. An existing platform workforce service would be preferable for connected mode when its identity and workforce contract are available. The inspected platform contracts did not establish one.

The current configuration carries a local native toolchain cost in setup time and disk space. It has no paid service allocation. An approved future federation must keep one writer, export the standalone data, preview business and subject mappings, reconcile records, freeze old writes and verify new read paths before switching. [Architecture](../03-ARCHITECTURE.md)
