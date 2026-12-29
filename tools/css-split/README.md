# tools/css-split - how the four stylesheets are generated, and how the split is measured

The page used to load 22 stylesheets in a fixed order, so every rule's meaning depended on where it
sat in that order. It now loads four: `base.css` for the rules that are not tied to one view, and
`students.css`, `attendance.css`, `dashboard.css` for the rest. This directory holds the two tools
that produced it and the one that measures it, so the result can be reproduced and checked by
anyone with the history, not only by whoever ran it the first time.

## Regenerating the sheets

```
node tools/css-split/split.mjs --from <rev-before-the-split> --out /tmp/css-split
diff /tmp/css-split/base.css base.css
```

The 22 sheets are read out of the git revision, not the working tree, because the split deleted
them. `diff` should show nothing. If it shows a rule, the shipped file and the generator disagree,
and the generator is the one to fix.

Two files drive it:

- **`partition.json`** - the recorded partition: rule id to view. Ids come from a top-level walk of
  each sheet with nested `@media` flattened into one condition, and the generator repeats that walk
  exactly so the ids line up.
- **`pins.json`** - the pin list, as data. See below.

## Pins: the list is the design

A selector is pinned when its rule must keep the exact cascade position it has today, because a
rule for the same selector at the same specificity lives in another sheet and the two disagree.
Pinning keeps every copy of it in `base.css` in the original file order, so the argument they had is
the argument they still have. Each entry carries its reason; the list is not a workaround list, it
is a set of decisions someone can argue with.

**The comma trap.** A rule's prelude can be a comma-separated pair, `#attendanceView .save-row,
#planButtons`. Pinning one half of that pair pins the whole rule, which moves the other half
*without its competitor*, and the competitor then wins. That is how `#planButtons` was pinned and
`.save-row` still moved: the attendance save bar went from 14px to 66px at 1280, and would have
printed that way. Entries that travel as a pair say so in `pair`.

## Measuring: `sweep.mjs`

```
node tools/css-split/sweep.mjs <tree-before> <tree-after>      # KT_WIDTHS=360,768,1280
```

Computed style of every element in every view, on both trees, compared property by property. A rule
that moves in the cascade and starts winning an argument shows up here while every rule still
exists and every screenshot still matches. Screenshots cannot see this: three separate defects in
this work were invisible in 33 identical screenshots.

### What it cannot see, as two separate limits

1. **Element coverage.** It sees what is in the DOM and visible. Anything created at runtime and
   hidden at rest is outside it. `.bd-dash` is injected by `birthday-ui.js` and hidden, so the
   resting sweep compares a hidden element and sees the same `display` whatever the print block
   says. The pins cover that gap.
2. **Property coverage.** For an element it does see, it can only report the properties it samples.
   The first version sampled 22 and did not include `bottom`, so a rule that moved the attendance
   save bar from 14px to 66px at 1280 was invisible to a sweep that reported zero. The property list
   is the coverage of the measurement.

Merging the two would hide the more dangerous one: the property list was narrow and nothing said so.

### The property list, and why each group is there

- **type** (`font-size`, `font-weight`, `line-height`, `letter-spacing`, `white-space`, `text-align`,
  `text-overflow`, `direction`) - what a moved rule usually changes, and what a reader notices first.
- **colour and paint** (`color`, `background-color`, `background-image`, `border-color`,
  `box-shadow`, `outline-width`, `opacity`, `visibility`) - where a later rule re-colours an element;
  the `.chip` family changed this way.
- **box** (`margin-*`, `padding-*`, `border-*-width`, `border-radius`, `width`, `height`, `min-*`,
  `max-*`) - the geometry a rule move changes silently.
- **position** (`position`, `top`, `right`, `bottom`, `left`, `inset`, `z-index`, `transform`,
  `overflow-x`, `overflow-y`) - `bottom` is here because its absence hid the save bar defect.
- **layout** (`display`, `grid-template-columns`, `grid-template-rows`, `flex-direction`,
  `flex-wrap`, `flex-grow`, `flex-shrink`, `flex-basis`, `align-items`, `justify-content`, `gap`,
  `row-gap`, `column-gap`, `order`) - a rule that moves out of a `@media` shows up as a layout
  change; `.sheet-grid` was lost that way once.
- **motion** (`animation-name`, `transition-property`) - so a rule that stops applying is visible,
  sampled only after the animations are settled.

### Settling before sampling, and the two cases

- **Finite animations finish** (`a.finish()`).
- **Infinite animations are paused and parked at time 0**, because `finish()` cannot settle them: a
  floating orb was being sampled at `matrix(...,3.3908,...)` against `3.39083`, which is a frame,
  not a difference.

Parking *every* animation at time 0 is wrong, and the sweep found that out: it rewinds a reveal that
had already run, which read as `opacity: 1 -> 0` on a students KPI card. The two cases are handled
separately for that reason.

The view's text **and** geometry have to stop changing before the styles are sampled: `innerText`,
the view's own height, its element count and the sum of its children's heights, stable for three
consecutive samples. Text alone was not enough, because a view can have its final text while it is
still laying out.

The boot overlay (`#bootMsg`, `#bootOverlay`) is excluded **by name, with the reason**: it is a
transient status line whose width follows the text it shows at that instant, not the cascade. A
named exclusion with a reason is fine; a silent one is how the first attempt got through.
