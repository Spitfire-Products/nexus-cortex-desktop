// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Spitfire-Commercial
// Copyright (c) 2025-2026 Spitfire Products. See LICENSE and LICENSE-COMMERCIAL.md.
// own.ts — a lookup in an object used as a table, with a key that a caller or a backend supplied. Only the table's OWN entries count: `constructor`, `toString`, `__proto__` and the other names every
// object inherits are unknown words like any other (they would otherwise give a function, and its source text in a result).
export const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(table, key) ? table[key] : undefined);
