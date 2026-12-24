# Sealed solitaire deals

- file: `tools/solitaire/sealed/deals.json` (not in git)
- sha256: `a7d27b4e02e8674e8a85ad99d5f6acb24cef3852c95499a1fd85d1ada2c0a481`
- created: 2026-12-22T13:56:59.536Z
- deals: 10000, standard solitaire (2 to 99, hand of 7, no wild cards)
- made by: `seal.ts`, each deck shuffled with cryptographic random numbers, no seed

For one final use. Only `referee.ts --sealed` opens the file; it checks the hash and records each use in `USAGE.md`.
