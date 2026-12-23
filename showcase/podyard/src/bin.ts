#!/usr/bin/env node
import { run } from "@aclx/core";

import { cli } from "./cli.ts";

await run(cli);
