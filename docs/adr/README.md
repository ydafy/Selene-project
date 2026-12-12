# Architecture decision records

One file per decision that people, CI, or agents must follow or audit: a money or data rule, an architecture choice, a product scope limit, or a workflow rule. Write one when the maintainer settles a question that the code alone cannot explain.

Decisions up to 2026-12-09 are in [`docs/decision-log.md`](../decision-log.md), which is frozen. Engram keeps how a decision was reached (the discussion, the debugging, the dead ends); the record here keeps the decision itself ([0002](0002-repository-holds-rules-engram-holds-memory.md)).

## Write one

1. Copy [`template.md`](template.md) to a new file named with the next free number and a short kebab-case title, such as 0003-short-title.md.
2. Fill it from the conversation. List only alternatives someone actually considered.
3. Add it to the list below in the same commit as the change it governs.
4. Never rewrite the decision of an `Accepted` record. A new record replaces it: set the old one's status to `Superseded by NNNN`, in its file and in the table below, and link back.
5. If `main` gained a record with your number while your branch was open, take the next free number when you rebase and fix every link to it.

## Records

| Number                                                          | Decision                                                                       | Status   |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------ | -------- |
| [0001](0001-record-decisions-as-adrs.md)                        | Record decisions as one file each                                              | Accepted |
| [0002](0002-repository-holds-rules-engram-holds-memory.md)      | The repository holds the rules; Engram holds the learning                      | Accepted |
| [0003](0003-seller-pays-a-frozen-shipping-reserve.md)           | Charge the seller a shipping reserve frozen at publication                     | Accepted |
| [0004](0004-ship-paquetexpress-ground-through-envia.md)         | Ship with Paquetexpress ground through Envia, with no carrier coverage promise | Accepted |
| [0005](0005-explain-seller-payout-in-words.md)                  | Explain the seller's payout in words, not as deductions                        | Accepted |
| [0006](0006-triage-review-findings-by-truth-and-consequence.md) | Triage review findings by truth and consequence                                | Accepted |
| [0007](0007-answer-legacy-row-findings-as-not-applicable.md)    | Answer legacy-row findings as not applicable                                   | Accepted |
| [0008](0008-scope-admin-web-1-0-as-an-inbox.md)                 | Scope admin-web 1.0 as an inbox for three operators                            | Accepted |
| [0009](0009-agents-merge-their-own-pull-requests.md)            | Agents merge their own pull requests, except controls and vulnerability fixes  | Accepted |
