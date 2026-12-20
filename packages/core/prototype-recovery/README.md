# Recovery authoring · throwaway prototype

Can the author write one flow that still works when the original input and output are gone? Open [the interactive demo](recovery.html) directly. The first two cases exercise that choice. The remaining cases isolate a lost response, late success, a protected Step and ordinary completion.

## Compare the two forms

- [List issues](list.ts) uses a normal read handler. No history or recovery declarations. Exporting the same `execution` object makes the read available to typed `next()`.
- [Create an issue](create.ts) uses the existing full-input handler as one implicit Step. It prepares private evidence before the first write. A title match cannot prove creation. A linked receipt could. Without a way to obtain one, declare `reconcile: "none"`.
- [Upload a Video](upload.ts) names stable Steps and selects the required set once. On Resume, `required` reads the stored set. `step` checks the relevant inputs and invokes only eligible callbacks. When creation is confirmed, `step("video", …)` supplies validated `{ videoId }` and skips the upload. A missing ID permits a verified read. An uncertain creation blocks both dependent changes. The two subsequent calls are independent. A normal refusal of the thumbnail leaves the playlist eligible. aclx stops new dispatches for fatal failures or Cancellation.
- [Additional cases](other.ts) exercise a write with no scope or check, a keyed implicit Step with a custom Resource type and validated Dependencies, and a keyed Step inside a non-keyed command. The provider calls are hypothetical. No claim about either reference CLI supporting request receipts, final rollback or deduplication is implied.

A separate `resume` handler could leave the original full-input handler untouched. It would have to reproduce ordering, independence and prerequisite checks. Requiring full input on every Run would instead couple a playlist insertion to a missing video file. The proposed shared form puts these decisions in one place at the cost of an explicit input selection per Step. The outer handler sees no full input. Its initial result is transient. The prototype allows `undefined` on the explicit path, so aclx must reject a missing required original result at runtime. Resume emits its own report.

## Division of work

| App                                                                                                                                                               | aclx                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pick a stable CLI discriminator per package, resolve current actor and target from validated scope input and fresh Dependencies, or explicitly choose no scope.   | Use package name and discriminator across changes to version and binary name. Compare the scope again for each continuation and enforce ownership and Confirmation.                                                               |
| Select safe fields with `retain` and a subset with `inspect`. Version input semantics and recovery data separately.                                               | Keep other original choices as fingerprints where needed. Never expose private evidence or keys. Validate old data before reuse. Unsupported data blocks only work that needs it.                                                 |
| Name the fields a Step needs and identify business values from Dependencies. Supply secrets again when needed.                                                    | Check all business input on keyed repeat. On Resume by ID compare only what unfinished work needs, including resupplied secrets. Resolve a fingerprinted Source against a single snapshot. Keep ordinary file reads lazy.         |
| Use read-only `prepare` to recheck authority, target and versions. Supply a unique Step key once and verify current remote coverage against the original request. | Validate and commit intent, evidence and original key before `perform`. Reuse the stored key. An uncertain keyed change requires current protection. A failed dispatch defaults to unknown. Only aclx derives partial completion. |
| Verify a candidate and return one finding per requested uncertain Step.                                                                                           | Validate the entire batch before one atomic commit. Reject duplicates, omissions, invalid causes and foreign IDs. A successful check may leave uncertainty.                                                                       |
| Pass the shared signal through Dependencies, scope, plan, check and execution.                                                                                    | Validate `execution.timeoutMs` as a positive safe integer in milliseconds. Share the shorter command or caller budget from Run start. Preserve late business evidence and the first cancellation cause.                           |
| Optionally suggest a read or a strategy.                                                                                                                          | Recheck the loaded target, input identity, disclosure rules and strategy eligibility. Drop unsafe advice with a warning. Preserve the primary failure.                                                                            |

## Try the probes

After the workspace build, run these from this directory.

```sh
sh probe.sh
node guards.ts
```

[The type probe](probe.sh) overlays copies of the built MVP declarations in an ignored directory. [The proposed types](contract.ts) cover the examples only. [CLI registration](cli.ts) uses the actual lazy tree and [Dependencies factory](deps.ts). MVP factory checks reject a required signal until HostView gains it. Keep effect lookup off the default export to avoid the inference cycle. Extend checkCli and testCli to check the named execution export against the definition. Render typed timeouts through argv, pass the caller signal out of band and require the key for ordinary keyed execution. A dry run can omit it. Distinguish original output from a continuation report in test results.

[Runtime probes](guards.ts) exercise batch validation, unsafe suggestions, timeouts, cancellation and the difference between lazy and snapshot reads. They use temporary files and simulated facts. The demo and probes do not implement the pipeline, durable storage, provider integrations or a complete error catalog. The sample models fixed Step names. Repeated instances such as per-directory installations would need stable IDs per instance.

## Basis for comparison

[RFC 9110 §9.2.2](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2) gives normative SHOULD NOT guidance for automatic retries of non-idempotent HTTP methods. [RFC 6750 §5.3](https://www.rfc-editor.org/rfc/rfc6750.html#section-5.3) requires protecting bearer tokens. The [HTTP Idempotency-Key proposal §§2.2–2.5](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-idempotency-key-header-09#section-2.2) is a draft. [RFC 8785 §3](https://www.rfc-editor.org/rfc/rfc8785.html#section-3) is informational. [gRPC deadline propagation](https://grpc.io/docs/guides/deadlines/#deadline-propagation) is an industry example. The TypeScript interface, storage exclusions, timing units and per-Step eligibility rules are aclx choices.
