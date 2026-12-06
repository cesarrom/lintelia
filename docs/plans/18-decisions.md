# 18 — Decisions: a DMN engine in the workflow engine

Status: **implemented** ([0015](../changes/0015-decisions.md), modeler, second approver and conduct rules [0017](../changes/0017-regulated-decisions.md)). Replaces JSONata as the place where an institution's
*policies* live (JSONata stays for wiring: mapping values between steps).

## 1. What it is

| Piece | Where |
| --- | --- |
| FEEL: lexer, parser, evaluator, 100+ built-in functions | `packages/dmn/src/feel` |
| Decision tables (11 hit policies), boxed expressions, business knowledge models, the DRD | `packages/dmn/src/model` |
| Gap / overlap / unreachable-rule analysis | `packages/dmn/src/analysis` |
| DMN XML in (1.1–1.5) and out (1.3 with the diagram) | `packages/dmn/src/xml` |
| Models, immutable versions, the log of decisions, pins | `apps/core/src/decisions`, migration `0027_decisions.sql` |
| The workflow component `decision` | `apps/core/src/engine/components/decision.ts` |
| Modeler, case page, node and step form | `apps/web/src/app/modules/private/decisions/modeler`, `cases/CaseDecisions.tsx`, `catalog/DecisionStepForm.tsx` |

`@repo/dmn` is pure: no I/O, no clock, no randomness, one dependency (decimal.js). The API and the browser run the same
code, so what the editor shows while typing is what the engine will do.

## 2. Same inputs, same outputs

- Numbers are decimals with 34 significant digits, half-even (decimal128): `0.1 + 0.2 = 0.3` on every machine.
- `now()` and `today()` are refused at publication: the date a decision is taken on is an **input**, recorded.
- Text is ordered by code point, never by locale; calendar arithmetic uses no `Date` and no host time zone.
- The only limit is a budget counted in steps (never in time): an expression that does not end fails at the same step
  everywhere. Regular expressions that could take exponential time are refused.
- Inputs are strict: `"5000"` is not a number. A missing or wrong input is an error of the decision, the same one every
  time, never a silent `null`.

Two things to know. IANA zones (`@Europe/Madrid`) use the runtime's time-zone tables: prefer offsets in policies. Results
leave as JSON numbers (nearest double); hashes are computed on the exact 34-digit values.

## 3. Hit policies where the specification leaves room

| No rule applies, no default | Result |
| --- | --- |
| U, A, P, F | `null` |
| R, O, C | `[]` |
| C+, C# | `0` |
| C<, C> | `null` |

`U` with two applicable rules and `A` with different results are errors of the decision (they cannot be published when
the analysis can see them, and stop the case when it could not).

Extensions: the type `integer` (whole numbers: the gap between `<= 10` and `>= 11` is none), `optional` inputs, a reason
for accepted gaps, test cases. They travel in `extensionElements`, so a DMN export imports back unchanged.

## 4. Checks at publication

Errors refuse the publication (`422` with every reason):

1. the model: syntax, unknown names, types, circles in the requirements, clocks, outputs outside their values;
2. **gaps**: combinations of inputs no rule covers, in U/A/P/F tables without a default output — unless the table says why
   they are intended (`acceptGaps.reason`, recorded in the version and the audit log);
3. **overlaps**: rules that both apply, in U tables; with different results, in A tables;
4. the model's **examples** (test cases) that no longer hold;
5. **published workflows** the new version would break: a new required input nobody maps, a value with no branch.

Rules that can never apply or never win are warnings, recorded with the version.

**How the analysis works.** Each column is cut into the segments its cells distinguish; a cell is constant on a segment, so
it is tested on one witness value of each *with the evaluator that runs decisions*. Gaps are found with a decision diagram
over the columns (exact; equal sub-problems shared), overlaps pair by pair. Output values of a decision are the domain of
the columns that read it. Cells that depend on other values (`> limit`, `contains(?, "x")`) cannot be decided before running:
what rests on them is reported as *possible* (a warning).

## 5. Versions and pins

Publishing freezes the draft as the next version, with the SHA-256 of its canonical JSON. The application role may only
change a version's `status` (column grants), and may only insert into the log. A version whose content no longer matches
its checksum decides nothing.

A case records, **when it is created**, the version of every model its workflow uses (`cases.decision_pins`):

| `version` of the step | Version used |
| --- | --- |
| `case` (default) | the one published when the case was created |
| `publish` | the one published when the workflow version was |
| a number | that one |

Sub-workflows and functions inherit their parent's pins: one application is decided by one set of rules. A case opened
before this existed is pinned when it first decides.

## 6. When the worker dies

A step journals its resolved inputs, then decides inside one durable action: evaluate, write the decision down
(unique per case and step execution), audit. If the worker is lost

- before writing: the step runs again and decides the same;
- after writing, before Restate journals the answer: the step runs again, decides again, and **must agree** with what is
  written (`decision.reevaluated`, identical). Anything else is `decision.diverged`: the case stops;
- after journaling: the case goes on from the journal.

`POST /decision-evaluations/cases/:id/replay` takes every decision of a case again, any time later, and compares.

## 7. The modeler

A model is drawn and written in its modeler (`/app/decisions/:key`, or over the workflow editor from the node), made to be
familiar to whoever knows Camunda's:

- **Diagram** (DRD in DMN notation): palette (click and place, or drag), context pad (append, connect, annotate, rename,
  delete), lasso, find, undo/redo, copy/paste, keys; what is being tried shows its result in each decision; a layered layout
  with room for long lines, kept as soon as something is moved.
- **Decision table**: hit policy in the corner, *when / and / then / and*, predefined values as chips, choices instead of
  FEEL (compare, between, is one of…), menus on rows, columns and cells, drag to reorder, spreadsheet paste; gaps and
  overlaps below, with *Add rule*.
- **Expressions** (FEEL, names proposed, mistakes shown), boxed contexts, lists, relations, invocations.
- **XML**: the DMN file, readable and editable.
- **Beside it**: properties, test, checks, versions, approval.

In the workflow editor *DMN decision* is a node of its own group: existing models are in the palette with their inputs
matched and one branch per answer, the node shows the tables it decides with, and *New decision* makes a model from the
workflow's inputs.

## 8. Conduct rules (United States, Florida)

Each model says what it is used for (`conduct.use`); without it, it cannot be published. For consumer uses
(`packages/dmn/src/model/conduct.ts`, [compliance](../compliance/us-florida.md)):

- inputs about religion, political opinion or a social credit score: refused (Fla. Stat. 655.0323);
- for credit, inputs on a prohibited basis of Regulation B: refused unless `justification` says the permitted use, which the
  approver reads; proxies warn; identifiers are refused;
- credit declares its adverse action and the decision that gives the principal reasons, with an example; **a result that is
  adverse and has no reason is an error of the decision**, when published and when running.

It reads names: it finds the honest mistake and makes the rest a matter of record. It does not replace a fair-lending
review. The step *Adverse action notice* gives the notice of Regulation B and the FCRA.

## 9. The second person

`decisions:publish` submits (`POST /decisions/:key/publish` → `202`): the draft, its checksum and the checks are frozen.
`decisions:approve` (compliance officer, administrator) approves or rejects **exactly that**, reading what changed
(`diffModels`) and what it would have changed (the last 200 recorded decisions taken again with it). Nobody approves what
they submitted or edited since the last version; API clients never approve; it expires in 14 days; without a second person
nothing is published. Migration `0028` holds the same rules in Postgres: a version can only be inserted for an approved
review with its checksum, by somebody else than its author.

## 10. Not built

Decision services and imports between models (left out on import, with a remark), PMML/Java functions (refused), a second
approver for publishing decisions (the pieces exist: access changes, docs/plans/15), simulation of a draft over past
decisions (the log has what it needs), a visual difference between versions.
