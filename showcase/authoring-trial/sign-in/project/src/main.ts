#!/usr/bin/env node
import { run } from "@aclx/core";

import { cli } from "./cli.js";

await run(cli);
