# United States, Florida: what the law asks and where the platform answers

Scope: consumer banking and lending by institutions in Florida. This is an engineering map, **not legal advice**: it says
which rule led to which control, how the control is tested, and what is missing. It has to be read by the institution's
counsel and compliance officer before anything goes live, and the legal texts themselves were not re-checked online while
writing it (the environment has no internet): verify citations and amounts against the current text.

Who is responsible: the institution is the creditor / financial institution; Lintelia is its service provider (16 CFR
314.4(f), interagency third-party risk guidance). "Status" speaks about the platform, not about an institution's program.

| Status | Meaning |
| --- | --- |
| ✅ | built and tested here |
| ◐ | partly: see the note |
| ○ | not built: see *Gaps* |
| ⚙ | the institution's or the operator's, the platform only supports it |

## 1. Data protection

| Rule | Asks | Control | Status | Evidence |
| --- | --- | --- | --- | --- |
| GLBA Safeguards Rule, 16 CFR 314.4(c)(3) | customer information encrypted at rest and in transit over external networks | each institution's data sealed with its own key before storage: database, files, workflow journal, Redis ([encryption](../architecture/encryption.md)); production refuses to start without TLS everywhere | ✅ | ENC-01…04, `encryption.test.ts` |
| 314.4(c)(1), (c)(5) | access controls, MFA | roles, least privilege, second factor, SSO, IdP groups | ✅ | FIA-*, RBAC tests |
| 314.4(c)(6) | secure disposal; data minimization | institutions that leave: key destroyed (crypto-shredding); decisions' values are not in the audit trail; push notifications carry nothing | ◐ | ENC-02, APP-16; record retention schedules ○ |
| 314.4(c)(7), (c)(8) | change management; activity logs | second approver for decisions and (by policy) access; hash-chained append-only audit | ✅ | DEC-09, audit tests |
| 314.4(d) | penetration tests / continuous monitoring | | ⚙ | |
| 314.4(j) | notify the FTC of events affecting ≥ 500 consumers within 30 days | no incident register | ○ | |
| FIPA, Fla. Stat. 501.171(2)–(4) | reasonable security; notice to individuals within 30 days; to Legal Affairs when ≥ 500 | encryption (data rendered unusable is outside "breach" when the key is not taken); no breach workflow | ◐ | |
| FIPA 501.171(8) | dispose of customer records | | ○ | retention schedules |
| GLBA Privacy Rule, 12 CFR 1016 | privacy notices, opt-out | consents with versions; notices themselves are the institution's | ◐ ⚙ | consents tests |
| Fla. Stat. 655.059 | books and records of institutions are confidential | tenant isolation by row level security **and** by key | ✅ | isolation tests, ENC-02 |
| Florida Digital Bill of Rights, 501.701+ | consumer rights (GLBA institutions and data are exempt) | export / erasure requests with legal retention | ◐ | data request tests |
| Data residency | no federal rule; contracts and examiners expect the U.S. | keys must be in a `us-*` region or the API does not start | ✅ (keys) ⚙ (hosting) | `encryption.test.ts` |

## 2. Lending

| Rule | Asks | Control | Status | Evidence |
| --- | --- | --- | --- | --- |
| ECOA / Reg B, 12 CFR 1002.4, 1002.6 | no decision on a prohibited basis; age and public assistance only as permitted | a model used for `credit` cannot be published with inputs named for a prohibited basis unless the permitted use is written down; the approver reads it | ✅ as far as names go | DEC-10, `conduct.test.ts` |
| 1002.6(b)(5) | retirement, benefits, part-time and support income counted | template: every income source at the same weight; no age limit, no surcharge | ✅ | SCN-13 "retired at 83" |
| 1002.9(a) | notice within 30 days | step *Adverse action notice* with its deadline; late ones flagged | ✅ | DEC-10 |
| 1002.9(b)(2) | specific principal reasons | a credit decision that declines without a reason is an error; empty reasons ("score too low") are refused; four at most | ✅ | DEC-10, `compliance.test.ts` |
| FCRA, 15 U.S.C. 1681m(a) | agency, free report, dispute, score, range, factors | in the notice when a report was used | ✅ | DEC-10 |
| 1002.12 | keep applications and evaluations 25 months | evaluations, versions, notices are append-only; no automatic deletion | ◐ | retention schedules ○ |
| Adverse-impact testing, proxies | | ZIP code, language, names warn; impact of a change measured on recorded decisions (counts) | ◐ | a fair-lending test needs demographic data (HMDA/BISG) ○ |
| Fla. Stat. 687.02, 687.03, 516.031 | usury: 18 % simple; licensed consumer finance tiers 36/30/24 % | the template caps the rate by amount, at the tier of the whole amount (never above the blended limit) | ✅ in the template | SCN-13 "the Florida cap holds" |
| Truth in Lending, Reg Z 1026.17–.18 | APR disclosures | | ○ | |
| Military Lending Act, 32 CFR 232 | 36 % MAPR for covered borrowers | | ○ | needs a DMDC check |
| E-SIGN, 15 U.S.C. 7001; Fla. Stat. 668.50 | consumer consent before electronic notices | consents are kept with version and time; the E-SIGN demonstration of access is not built: without it, send notices by post (cases without an e-mail are flagged `post_notice`) | ◐ | |

## 3. Accounts, cards, payments

| Rule | Asks | Control | Status | Evidence |
| --- | --- | --- | --- | --- |
| Reg E, 12 CFR 1005.6 | liability $50 / $500 tiers; nothing when the card was not lost | template `card-dispute`; suspicion never raises liability | ✅ in the template | SCN-15 |
| 1005.11(c) | provisional credit in 10 business days (20 for new accounts), resolve in 45 (90) | deadlines in calendar days, never later than the business days | ✅ in the template | SCN-15 |
| 1005.11(b), (c) | no police report or merchant contact as a condition | *Evidence* is what may help; nothing waits for it | ✅ in the template | |
| 1005.11(d) | written explanation, documents on request | message of the rejection | ◐ | |
| Reg Z, 1026.12(b), 1026.13 | $50; nothing collected nor reported meanwhile | *Amount Not Collectable* | ✅ in the template | SCN-15 |
| Fla. Stat. 655.0323 | no decision on political opinions, speech, affiliation, religion, social credit | inputs about them are refused for every consumer use, whatever is written down | ✅ as far as names go | DEC-10, DEC-11 |
| 655.0323(2) | reasons on request within 90 days, attestation | | ○ | |

## 4. Financial crime

| Rule | Asks | Control | Status |
| --- | --- | --- | --- |
| CIP / CDD, 31 CFR 1020.220, 1010.230 | identify customers and beneficial owners | parties, identity checks (connector), documents by risk in the template | ◐ |
| 1010.620 | enhanced diligence for senior foreign political figures | template: high by law | ✅ in the template |
| OFAC, 31 CFR ch. V | block, reject, report in 10 days | template: refuses; reporting ○ | ◐ |
| 1020.320, 31 U.S.C. 5318(g)(2) | SAR confidentiality | cases `requests_only` are never shown to the client; restricted case scopes | ✅ |
| MSB guidance; charities fact sheet (2020) | no blanket de-risking | charities are not a risk factor any more; MSBs: registration and license asked for | ✅ in the template |

## 5. Models and decisions

| Expectation | Control | Status |
| --- | --- | --- |
| Model risk management (SR 11-7 / OCC 2011-12): validation, change control, inventory | gaps/overlaps/examples at publication, **second person** (in the database too), immutable versions, what changed and what it would have changed, who and why in the trail | ✅ |
| Reproducibility for examiners | every decision recorded with version, inputs, rules; taken again with one click | ✅ |
| Use limitation | each model says what it is used for; undeclared models cannot be published | ✅ |

## 6. Accessibility

ADA title III: institutions are expected to meet WCAG 2.1 AA. The client app and portal use labelled controls, roles and
keyboard navigation; there has been **no audit** (○).

## Gaps, in the order we would close them

1. **Breach register and clock** (FIPA 30 days, FTC 30 days, banking regulators 36 hours — 12 CFR 53/225/304): incident, affected people by key, drafts of notices.
2. **Retention schedules and legal hold** per kind of record (25 months Reg B, 2 years Reg E/Z, 5 years BSA), with disposal.
3. **E-SIGN consent** with demonstration of access, before electronic-only notices.
4. **Truth in Lending** disclosures and **MLA** check in the lending templates.
5. **Blind indexes for names and e-mails** of people (they are in clear in `users`, under volume encryption): the index built for cases is the model.
6. **FIPS 140-3**: KMS endpoints are the FIPS ones; sealing runs in the runtime's BoringSSL, which is not a validated module in Bun. A FedRAMP-bound deployment needs a validated build.
7. Fair-lending outcome tests; OFAC reports; 655.0323 statements of reasons; WCAG audit.
