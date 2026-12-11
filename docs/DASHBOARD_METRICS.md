# Dashboard metrics: how to read them

Reference for two dashboard cards. Formulas for the forecast card come from `backend/app/services/analytics.py` (`forecast_summary`). The attainment card's figures were checked by arithmetic against the sample numbers, not against code.

All money figures are the USD values stored on the records (REQUIREMENTS.md, Currency); a rate change does not move them.

## 1. Quarter forecast card (example: Q3 FY26-27, current quarter)

Sample: forecast $3.06M vs $3.60M target, 85% of target.

| Figure | Sample | Meaning |
|---|---|---|
| Target | $3.60M | Sales target planned for the quarter. |
| Closed won | $636.5K | Deals already won in the quarter. |
| Commit | $2.42M | Open deals at funnel L1 (highest confidence) expected to close this quarter. |
| Best case | $200.0K | Open deals at funnel L2. Possible, but not counted in the forecast. |
| Pipeline (L3) | not shown | Open deals at funnel L3. Counts only toward coverage. |
| Forecast | $3.06M | Closed won + Commit. Best case is excluded. |
| % of target | 85% | Forecast / target. |
| Gap to target | $543.9K short | Target - forecast. |
| Weighted forecast | $2.09M | Open deals x stage probability. A separate, more conservative view; not the won + commit method. |
| Pipeline coverage | 0.9x | (Commit + Best case + Pipeline) / (target - closed won). |

Formulas:

```
forecast = won + commit
gap      = target - forecast
coverage = (commit + best_case + pipeline) / (target - won)     # blank when nothing is left to win
```

Reading the sample: coverage of 0.9x means the open pipeline is smaller than what is still needed (about $2.96M), so the target is out of reach even if every open deal closed. The gap ($543.9K) is larger than Best case ($200K), so closing all of Best case would still miss. More pipeline is needed. A common rule of thumb is 3x or more coverage.

## 2. Annual target attainment card (example: FY26-27, all teams)

Sample: $6.34M booked of $14.40M target, 44% of target, behind pace.

| Figure | Sample | Meaning |
|---|---|---|
| Booked | $6.34M | Closed-won value so far this fiscal year. |
| Target | $14.40M | Full-year target. |
| % of target | 44% | Booked / target. |
| Period elapsed | 61% | Share of the fiscal year already gone (224 of 365 days). |
| Expected by today | $8.80M | Target x period elapsed (14.40 x 0.61), i.e. where a straight-line pace would be today. |
| Variance to target | -$8.06M | Booked - full-year target. How far from the final goal. |
| Vs expected by today | -$2.47M | Booked - expected by today. How far behind the pace line. |
| Needed in remaining 141 days | $8.06M | Target - booked. What must still be won before year end. |
| Behind pace | flag | Shown because booked (44%) is below period elapsed (61%). |

Reading the sample: 61% of the year is gone but only 44% of the target is booked. To catch up, $8.06M must be won in 141 days, about $57K/day. The year-to-date rate was about $28K/day ($6.34M over 224 days), so the remaining run rate needs to roughly double.

Note: "Variance to target" and "Needed in remaining days" show the same size ($8.06M) because both are target - booked. The pace-based comparison is "Vs expected by today".
