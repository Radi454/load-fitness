# Coverage report - release 2026.12.1

Sample: 100 queries from plan §3 (data/sample-queries.json).

- answer in the first 5 results: **92/100 (92.0%)**
- any result at all: 93/100 (93.0%)
- missing: 8

| query | expected | got |
| --- | --- | --- |
| محشي كوسة | (no food in this release) | - |
| جبنة رومي | (no food in this release) | - |
| لبن رايب | (no food in this release) | - |
| سحلب | (no food in this release) | - |
| فسيخ | (no food in this release) | - |
| فتة | (no food in this release) | eg-kofta, usda-174032 |
| كنافة | (no food in this release) | - |
| فطير مشلتت | (no food in this release) | - |

The sample was written by the catalog path, not collected from testers. Plan §3 replaces it
with real queries from 5-8 beta users; until then this number is a floor, not a market result.
