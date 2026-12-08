# Gradebook

A dependency-free, browser-local weighted grade calculator. Open `index.html` directly or serve the `grade-calculator/` directory from any static host.

## Use

- Set category names and weights. The total must be 100%.
- Enter the course passing target. The initial 80% is editable, not a claim about any course policy.
- Add assignments, choose their category, and enter earned and possible points.
- Leave earned points blank for upcoming work; enter 0 for a graded zero.
- Enter all remaining assignments, including the final exam, to plan your final course grade.
- Change the what-if score to project an outcome. The required future score applies the same percentage to all pending work.
- Export/import a JSON backup to move between devices. Browser storage is local to the specific site and browser and is not an account sync.
- Pop out opens the calculator in its own window. Dark/light mode is available.

The Trauma preset includes category weights only: PPS 10%, assignments 25%, tests 40%, quizzes 25%. No personal grades are embedded. The example course uses synthetic data.

## Calculation model

For each category, scored assignment points are summed before calculating a percentage. The current course grade is the weighted average of category percentages with scored work, normalized by the sum of their active weights. Blank scores are excluded from current grades, while a numeric zero is included.

For projections, let `E_i` be graded earned points, `P_i` all entered possible points (graded and pending), `R_i` pending possible points, and `w_i` the category weight in percentage points. Then:

```
base = sum(w_i * E_i / P_i)
remainingWeight = sum(w_i * R_i / P_i)
projected = base + remainingWeight * scenario / 100
required = 100 * (target - base) / remainingWeight
```

Every positive-weight category needs entered points for projections. Required scores are displayed rounded upward to two decimals. Stored scores and calculations are not rounded. Recorded extra credit is supported when earned points exceed possible points; future scenarios are limited to 0–100%.

The app does not model dropped assignments, a separate exam minimum, LMS-specific weighting, or institutional rounding policies.

## Check the calculation engine

```
node --test tests/grade-math.test.cjs
```

No installation or build step is required. Hosted output is in `grade-calculator/`.
