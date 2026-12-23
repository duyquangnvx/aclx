# Execution declares the business effect statically, and `confirm` instead of `risk`

Every command declares `execution`, a union tagged by `effect`: `read`, or `write`/`destructive` with a required `idempotency` (`natural | keyed | none`) and an optional `confirm`. The Effect counts only business state; artifacts, caches and tokens the framework manages are not effects. Effect and idempotency are static and declare the worst case, so discovery can say what a command may do before any input exists; only `confirm` may be a function of the input. We dropped the source's `risk` level from the MVP because nothing would act on it without a policy engine, and kept the one behaviour the MVP enforces: whether a command needs `--yes`.

## Considered Options

- Top-level `effect`/`risk`/`idempotency` fields: no room for timeout and cancellation without new top-level keys, and no union to make illegal combinations (a `read` declaring a key) unconstructable.
- `risk: low | medium | high | critical` with defaults per effect: a hint no code reads until a policy engine exists, and a second axis an agent must interpret.
- Effect and risk as functions of the input (`sync --delete` becomes destructive): discovery could no longer state the worst case without running code.
- Separate business and infrastructure effects (`capabilities: { network, filesystem, credentials }`): useful for a permission policy, which the MVP does not have.
- A plan's failure as a variant of `planOutput` (`{ found: false }`): needs nothing from the framework, but the dry run exits 0 with `ok: true`, and every command describes the failure in a shape of its own instead of a code from the catalog.
- A real run that ignores a plan's failure and lets `run` report it: `run` would have to handle a missing plan in every command, and repeat the lookup that failed.

## Consequences

- `sync` is declared `destructive` even when most calls only write; `confirm: (input) => input.delete` keeps those calls free of `--yes`, and `--schema` shows `confirm: "conditional"`.
- A `write` or `destructive` command may add a `plan` for `--dry-run`, and declares it with `planOutput`, a Zod schema; each requires the other. Discovery can then say what a dry run returns before any input exists, as it does for `output`, and the framework parses every plan with the schema, so a plan that does not match fails as `INTERNAL` with nothing applied.
- A `plan` reports an Expected failure as `run` does, by returning `fail()` with `INVALID_INPUT` or a code that the command or the Dependencies factory declares ([ADR 0008](0008-expected-failures-are-returned-from-a-closed-catalog.md)). A plan that looks something up may find nothing to plan for; if it could only return a plan or throw, that would be `INTERNAL`, in a real run too, where `plan` runs first and its throw would hide the `NOT_FOUND` that `run` returns. That a dry run fails where the real run would is guidance: [AIP-163](https://google.aip.dev/163) says a validation-only request must fail if it determines that the actual request would fail. Returning it through `fail()` is an aclx choice.
- A plan's failure ends the Run before `run` is called, and its outcome is always `not_applied`, since a plan changes nothing: the type allows no other, and one that reaches the pipeline anyway is `INTERNAL`, still `not_applied`. The framework derives its recovery from that outcome as it does for `run`, so the code alone decides it, and a dry run advises what the real run would: `retry` repeats the call that failed, which is safe whatever the Idempotency because nothing was applied. This is an aclx choice.
- A plan that can still say what `run` would do may list what `run` would refuse as part of the plan, as `self skills install` does with its conflicts, so the caller sees all of them in one call. This is an aclx choice, looser than AIP-163.
- `--yes` records intent, not authorization: an agent can always pass it. Approval providers and `--confirm <target>` come after the MVP.
- `risk` can be added later without breaking existing declarations.
