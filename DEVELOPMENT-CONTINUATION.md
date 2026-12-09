# Relay development continuation

## Implemented in 9.0

- Invoice approval evaluates arithmetic, exact order references and quantities, approved quotation terms and technical specifications, matched goods receipts, prior payment evidence, linked discrepancies, unresolved discount or delivery-waiver commitments, and an optional dated manager policy. Approval and sign-off are scoped to the reviewed evidence. An explicit reviewer is required. The prototype uses local names and a decision log.
- Receiving records track accepted and rejected units by supplier, purchase order and SKU. Original delivery references deduplicate repeated imports. The order desk and verification route expose receipt evidence and gaps, and the invoice checkpoint distinguishes missing documentation from contradictions.
- Commitments support reviewed extraction proposals, source evidence, dates, linked fulfillment evidence, outcome revisions and reopening when a supporting record changes. The optional Ollama adapter uses real structured generation and validates verbatim supporting text. Automated tests exercise the adapter with synthetic responses. Live inference quality, latency, memory usage, and Hindi and Gujarati extraction need a benchmark with the installed model.
- The approval timeline, quantity simulation and isolated closure-delivery example exercise working business logic. The My work page collects assigned actions and incoming handovers on the current device.
- Coverage includes offline browser regressions and synthetic cases for exact cents, unrelated receipts, stale approvals, binding policy sign-offs, conditional commitment evidence, and the hold-to-approval path. Single order-line invoices are the current approval scope.

## Next development cycles

1. Run the local model against reviewed multilingual commitments, including conditional language and revised agreements. Measure grounded extraction precision and recall, unsupported dates, latency, and RAM/VRAM. Use those results to select the model size and optional embedding technology.
2. Extend the event model to returns, credits, supplier order acknowledgments, dispatch and quality approvals. Add explicit expected dates, exceptions and evidence of imports still outstanding. Add order-level sibling lines to reconcile multi-line supplier invoices safely.
3. Compile more natural-language policies into versioned definitions with narrow scopes, conflict checks, historical replay and approval. Use confirmed outcomes to suggest controls for repeat mistakes with a link to each occurrence.
4. Add source attribution and revision chronology across price, packaging, specification and production changes. Separate process hypotheses from established causes. Expand stress tests to pricing, schedule, cancellation, backup suppliers and handover gaps.
5. Reconstruct unlinked document fragments with candidate associations and a path for reviewers to confirm them. Add reliable supplier history and pricing comparisons, and track whether preventative controls led to a review before posting. Keep hypothetical exposure separate from settled spend.
6. Build authenticated account roles and an external integration API before connecting the prototype to payment posting, enterprise purchasing or shared production data. Add a reusable benchmark dataset and three-minute walkthrough spanning the extended workflow.
