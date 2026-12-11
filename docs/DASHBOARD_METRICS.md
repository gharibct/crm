# Dashboard metrics: how to read them

Reference for two dashboard cards. Formulas for the forecast card come from `backend/app/services/analytics.py` (`forecast_summary`). The attainment card's figures were checked by arithmetic against the sample numbers, not against code.

All money figures are the USD values stored on the records (REQUIREMENTS.md, Currency); a rate change does not move them.

Since 2026-12-11 every card exists in two measures (REQUIREMENTS.md, "Sales and Revenue measures"): **Sales Analysis**
counts a deal's whole value at its close date (actual for won, expected for open) against Sales targets; **Revenue
Analysis** counts revenue rows at their revenue dates against Revenue targets. "Booked" below means won in the chosen
measure. The Home quarter card uses the Sales measure.

## 1. Quarter forecast card (example: Q3 FY26-27, current quarter)

Sample: forecast $3.06M vs $3.60M target, 85% of target.

| Figure | Sample | Meaning |
|---|---|---|
| Target | $3.60M | Sales target planned for the quarter. |
| L0 | $536.5K | Deals already won in the quarter (Closed Won). |
| L0-X | $100.0K | Closed Won – Extension deals won in the quarter (Sales measure). Under Revenue, per the L0-X setting. |
| L1 | $2.42M | Open deals at funnel L1 (highest confidence) expected to close this quarter. |
| L2 | $200.0K | Open deals at funnel L2. Possible, but not counted in the forecast. |
| L3 | not shown | Open deals at funnel L3. Counts only toward coverage. |
| Forecast | $3.06M | L0 + L0-X + L1. L2 is excluded. |
| % of target | 85% | Forecast / target. |
| Gap to target | $543.9K short | Target - forecast. |
| Weighted forecast | $2.09M | Open deals x stage probability. A separate, more conservative view; not the L0 + L0-X + L1 method. |
| Pipeline coverage | 0.9x | (L1 + L2 + L3) / (target - (L0 + L0-X)). |

Formulas:

```
forecast = L0 + L0-X + L1
gap      = target - forecast
coverage = (L1 + L2 + L3) / (target - (L0 + L0-X))     # blank when nothing is left to win
```

Reading the sample: coverage of 0.9x means the open pipeline is smaller than what is still needed (about $2.96M), so the target is out of reach even if every open deal closed. The gap ($543.9K) is larger than L2 ($200K), so closing all of L2 would still miss. More pipeline is needed. A common rule of thumb is 3x or more coverage.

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
