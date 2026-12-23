import { openAsBlob } from "node:fs";

import { t } from "@aclx/core";
import { z } from "zod";

import { isMp3 } from "../../modules/mp3/mp3.ts";

const MEDIA_TYPE = "audio/mpeg";
const LEADING_BYTES = 3;

/** An MP3 file, by its first bytes and not its name. The handler gets a Blob, which reads the file from disk while it is sent. */
export const mp3 = t.defineType({
  name: "mp3",
  input: {
    wire: z.string().min(1),
    resolve: async (wire, io) => {
      const opened = await io.open(wire);
      if (!opened.ok) return opened;
      const { path } = opened.source;
      if (!isMp3(await opened.source.read(0, LEADING_BYTES))) {
        const where = path === null ? "on stdin" : `at ${path}`;
        const message = `Expected an MP3 file ${where}, but it starts with neither an ID3 tag nor an MPEG Layer III frame`;
        return { ok: false, message };
      }
      const source =
        path === null
          ? new Blob([Buffer.from(await opened.source.bytes())], { type: MEDIA_TYPE })
          : await openAsBlob(path, { type: MEDIA_TYPE });
      return { ok: true, source };
    },
  },
});
