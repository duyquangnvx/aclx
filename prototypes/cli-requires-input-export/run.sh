#!/bin/bash
# PROTOTYPE driver: variant x TS version x (all commands export input | one does not)
cd "$(dirname "$0")"
cp src/cli.ts src/cli.ts.orig
for v in defineCli defineCliA defineCliB defineCliD; do
  for mode in clean missing; do
    sed "s/import { defineCli }/import { $v as defineCli }/" src/cli.ts.orig > src/cli.ts
    [ $mode = missing ] && sed -i '' "s#status: () => import('./commands/status.js'),#status: () => import('./commands/status.js'), legacy: () => import('./commands/legacy.js'),#" src/cli.ts
    for tsc in node_modules/.bin/tsc node_modules/ts59/bin/tsc; do
      ver=$($tsc -v); out=$($tsc -p . --pretty false 2>&1); code=$?
      echo "=== $v / $mode / $ver / exit $code / $(echo "$out" | grep -c 'error TS') errors"
      echo "$out" | grep 'error TS' | sed 's/^/    /' | cut -c1-400
    done
  done
done
mv src/cli.ts.orig src/cli.ts
