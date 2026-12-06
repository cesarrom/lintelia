# 0015 — Decisions: DMN in the workflow engine

Design: [../plans/18-decisions.md](../plans/18-decisions.md). Tests: [below](#tests).

## For designers and policy owners

- **Build → Decisions**: decision models as diagrams and tables. Start from a template (personal loan underwriting,
  customer risk rating, card dispute triage), from scratch, or from a `.dmn` file. The page checks and evaluates as you
  type: results on the diagram, the rule that applies highlighted, gaps (one click makes them a rule), conflicts, mistakes in
  their cells. Values tried can be kept as **examples**, run at every publication.
- **Publishing** refuses gaps and overlaps the hit policy forbids, failing examples, `today()`, and versions published
  workflows could not use. Versions never change; each shows how many open cases still decide with it.
- **Workflow step *Decision model***: choose the model, match the inputs by name, branch on a result (one branch per value;
  publication checks that every value has one), choose which version a case keeps.
- **On the case**: *Decisions by rules* — version, what it was taken on, the rules that applied; *Take again* proves it.

## For the institution's systems

`POST /decisions/:key/evaluate` (`decisions:evaluate`) takes a decision with the published version, or a named one; it is
recorded. `GET /decisions/:key/dmn` exports DMN 1.3. New permissions: `decisions:read`, `decisions:manage`,
`decisions:publish`, `decisions:evaluate` (compliance officers publish but do not edit).

## Demo flows

`bun run demo:decisions` (run by the stack) puts in Demo Bank: three published models, the workflows *Personal loan*,
*Customer risk rating* and *Card dispute (decision tables)*, twelve cases, and a second version of the underwriting policy
published after the first loans.

## Fixed on the way

- Workflow editor: changing a step's configuration so that branches disappear lost the change (the edges were removed on
  top of the old nodes).
- *Update case* takes an expression as risk level.
- `@restatedev/restate-server` pinned to 1.7.12, as RESTATE.md documents (1.8.1 is not in the npm registry).
- The stub `apps/core/src/utils/dmn.ts` is gone.

## Tests

| Suite | What |
| --- | --- |
| `packages/dmn` (`bun test`) | 48 tests: the specification by hand; 4,000 random expressions against feelin; 400 random tables point by point (no gap or overlap missed or invented); hit policies; XML read by dmn-moddle; hostile input |
| `apps/core/test/decision-scenarios.test.ts` | the three scenarios × three versions × 30 vectors without the stack |
| `tests/decisions/*.spec.ts` (DEC-01…08) | models, checks, immutability, API, workflows, DMN files, UI |
| `tests/scenarios/decision-*.heavy.spec.ts` (SCN-13…15) | per scenario: 30 vectors; 750 evaluations, one result each; 30 cases; three publications with cases open |
| `tests/chaos/*.chaos.spec.ts` (X-10) | `kill -9` of the worker: at three exact points, with 30 cases in flight, between publications |

Expected results come from `apps/e2e/fixtures/decisions/oracle.py`: the policies written again in plain Python, with
decimal arithmetic, for the three versions. `bun e2e` runs the scenarios and the chaos tests after the others, one at a time; `bun e2e:chaos` only them.
