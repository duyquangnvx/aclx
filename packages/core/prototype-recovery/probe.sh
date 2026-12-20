#!/bin/sh
set -eu
cd "$(dirname "$0")"
test -d ../dist || { echo 'Run pnpm build at the workspace root first.' >&2; exit 1; }
mkdir -p .probe
cp -R ../dist/. .probe/
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from "node:fs"
for (const [file, before, after] of [
 ["definition/define","type FrameworkArgs = {","readonly signal: AbortSignal"],
 ["definition/deps","export type HostView = {","readonly signal: AbortSignal"],
 ["definition/define","E extends DeclarableCode = DeclarableCode> {\n    readonly name: N;","readonly identity: string"],
 ["schema/lib/define-type","type InputSide<S> = {","represent?(source:S): import('../../envelope/catalog.js').Json"],
 ["schema/lib/file-type","export interface FileSource extends SourceBrand {","stream(): AsyncIterable<Uint8Array>"],
]) {
 const path = ".probe/modules/"+file+".d.ts"
 const text = readFileSync(path,"utf8")
 if(!text.includes(before)) throw new Error("Expected MVP declarations in "+path)
 writeFileSync(path,text.replace(before,before+"\n    "+after+";"))
}
JS
pnpm --config.verifyDepsBeforeRun=false exec tsc -p tsconfig.json
