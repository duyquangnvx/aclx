# Execution declares the business effect statically, and `confirm` instead of `risk`

Every command declares `execution`, a union tagged by `effect`: `read`, or `write`/`destructive` with a required `idempotency` (`natural | keyed | none`) and an optional `confirm`. The Effect counts only business state; artifacts, caches and tokens the framework manages are not effects. Effect and idempotency are static and declare the worst case, so discovery can say what a command may do before any input exists; only `confirm` may be a function of the input. We dropped the source's `risk` level from the MVP because nothing would act on it without a policy engine, and kept the one behaviour the MVP enforces: whether a command needs `--yes`.

## Considered Options

- Top-level `effect`/`risk`/`idempotency` fields: no room for timeout and cancellation without new top-level keys, and no union to make illegal combinations (a `read` declaring a key) unconstructable.
- `risk: low | medium | high | critical` with defaults per effect: a hint no code reads until a policy engine exists, and a second axis an agent must interpret.
- Effect and risk as functions of the input (`sync --delete` becomes destructive): discovery could no longer state the worst case without running code.
- Separate business and infrastructure effects (`capabilities: { network, filesystem, credentials }`): useful for a permission policy, which the MVP does not have.

## Consequences

- `sync` is declared `destructive` even when most calls only write; `confirm: (input) => input.delete` keeps those calls free of `--yes`, and `--schema` shows `confirm: "conditional"`.
- A `write` or `destructive` command may add a `plan` for `--dry-run`, and declares it with `planOutput`, a Zod schema; each requires the other. Discovery can then say what a dry run returns before any input exists, as it does for `output`, and the framework parses every plan with the schema, so a plan that does not match fails as `INTERNAL` with nothing applied.
- [Retry and Resume](0029-retry-safety-and-recovery.md#who-initiates-another-attempt) respect Confirmation for each Run that can write. A conditional rule receives [its declared input fields](0032-inputs-and-planning-on-resume.md#what-each-callback-can-use). [Key requirements](0029-retry-safety-and-recovery.md#keys-and-the-affected-system) distinguish execution from dry runs.
- `--yes` records intent, not authorization: an agent can always pass it. Approval providers and `--confirm <target>` come after the MVP.
- `risk` can be added later without breaking existing declarations.
