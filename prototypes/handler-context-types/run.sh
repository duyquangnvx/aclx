#!/bin/bash
# PROTOTYPE driver: mechanism variant x TS version.
#   A<ctx>/<check>/<next> : ctx lookup CtxA1 (indexed ReturnType) or CtxA2 (conditional infer);
#                           defineCli check pair (ADR 0017 as settled, reads `default`), presence (reads only `input`) or none;
#                           handlers with or without next() calls.
#   B, C1 (createCommands<AppContext>()), C2 (createCommands(makeContext)): ADR 0017 pair check and next() kept.
#   "/errors" suffix: @ts-expect-error lines stripped, to show what the messages look like.
cd "$(dirname "$0")"
TSCS="node_modules/.bin/tsc node_modules/ts59/bin/tsc"
backup() { for f in "$@"; do cp "$f" "$f.orig"; done; }
restore() { for f in "$@"; do mv "$f.orig" "$f"; done; }
strip_expect() { for f in "$@"; do sed -i '' '/@ts-expect-error/d' "$f"; done; }
check() { # label dir
  for tsc in $TSCS; do
    ver=$($tsc -v); out=$($tsc -p "$2" --pretty false 2>&1); code=$?
    echo "=== $1 / $ver / exit $code / $(echo "$out" | grep -c 'error TS') errors"
    echo "$out" | grep 'error TS' | sed 's/^/    /' | cut -c1-600
  done
}
SRC_A="a/src/core.ts a/src/commands/close.ts a/src/commands/reopen.ts a/src/commands/status.ts a/src/next.test.ts a/src/cli.test.ts"
SRC_B="b/src/commands/close.ts b/src/commands/reopen.ts b/src/commands/status.ts b/src/next.test.ts b/src/cli.test.ts b/src/factory-mismatch.ts"
SRC_C="c/src/app.ts c/src/commands/close.ts c/src/commands/reopen.ts c/src/commands/status.ts c/src/next.test.ts c/src/cli.test.ts"

a_variant() { # ctx check next mode
  backup $SRC_A
  sed -i '' "s/^type Ctx = CtxA1;/type Ctx = $1;/" a/src/core.ts
  case $2 in
    presence) sed -i '' 's/ & RequirePair<G>): Cli<G, F>/ \& RequirePresence<G>): Cli<G, F>/' a/src/core.ts ;;
    none) sed -i '' 's/ & RequirePair<G>): Cli<G, F>/): Cli<G, F>/' a/src/core.ts ;;
  esac
  [ "$3" = nonext ] && sed -i '' '/next(/d' a/src/commands/*.ts
  [ "$4" = errors ] && strip_expect a/src/commands/*.ts a/src/next.test.ts a/src/cli.test.ts
  check "A/$1/$2/$3${4:+/$4}" a; restore $SRC_A
}

for ctx in CtxA1 CtxA2; do for chk in pair presence none; do for nx in next nonext; do a_variant $ctx $chk $nx ""; done; done; done
a_variant CtxA1 presence next errors

backup $SRC_B; check "B" b; strip_expect $SRC_B; check "B/errors" b; restore $SRC_B
for v in C1 C2; do
  backup $SRC_C; [ $v = C2 ] && sed -i '' 's/createCommands<AppContext>()/createCommands(makeContext)/' c/src/app.ts
  check "$v" c; strip_expect c/src/commands/*.ts c/src/next.test.ts c/src/cli.test.ts; check "$v/errors" c; restore $SRC_C
done
