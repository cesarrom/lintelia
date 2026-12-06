# 0017 — Regulated decisions: modeler, second approver, encryption, United States / Florida

- **DMN decision** is a node of its own in the workflow editor (group *Decisions (DMN)*): models in the palette, a preview of
  the tables on the node, *New decision* from the workflow's inputs, the modeler opened over the workflow.
- **Modeler** like Camunda's: DRD with palette and context pad, decision table view, expressions, XML, undo, checks beside.
  Replaces the form-like editor of 0015. [Plan 18 §7](../plans/18-decisions.md).
- **Two people publish a decision** (breaking): `POST /decisions/:key/publish` now submits (`202`); `…/review/approve` by
  somebody with the new permission `decisions:approve` who did not edit it. Compliance officers hold it instead of
  `decisions:publish`. Enforced in Postgres too (migration `0028`).
- **Conduct rules**: `conduct.use` on every model (undeclared models cannot be published), prohibited bases, adverse action
  with principal reasons; step *Adverse action notice* and `case_notices` (`0029`), shown to the client and the team.
- **Templates rewritten** for the United States: the loan model no longer declines by age nor charges retired people, counts
  every income source, caps the rate by Florida law; card disputes follow Regulations E and Z (suspicion never costs the
  client their credit); customer risk follows BSA/OFAC. Published versions of the old templates keep deciding their cases.
- **Encryption** with each institution's key (`0030`, [architecture](../architecture/encryption.md)): database, files,
  journal, Redis; rotation; crypto-shredding; production guard. Existing databases: `bun run encryption seal`.
- API errors and logs no longer contain statements or their values (they did: a failed insert answered with what it held).
- The API now checks the answers of forms it is sent (it accepted any object).
- Shipped defaults are U.S.: dollars, en-US dates, routing numbers, FDIC wording.
- Fakes: `fake-services/kms` (AWS KMS). Compliance map: [../compliance/us-florida.md](../compliance/us-florida.md).
- Tests: DEC-09…DEC-12, ENC-01…ENC-04, `conduct.test.ts`, `encryption.test.ts`, `compliance.test.ts`.
