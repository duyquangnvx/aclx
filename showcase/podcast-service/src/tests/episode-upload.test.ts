import { describe, expect, test } from "vitest";

import { ANA, BEN, get, problemIn, start } from "./client.ts";
import {
  episodeIn,
  FERRY,
  FERRY_AUDIO,
  FERRY_AUDIO_SHA256,
  formOf,
  mp3,
  postEpisode,
  upload,
} from "./episodes-client.ts";

describe("uploading an Episode", () => {
  test("creates a Draft that can be read by its ID, its description unchanged", async () => {
    const service = await start();

    const created = await upload(service);
    const episode = await episodeIn(created);
    const read = await get(service, `/episodes/${episode.id}`);

    expect(created.status).toBe(201);
    expect(episode).toMatchObject({
      ...FERRY,
      status: "draft",
      showId: null,
      hasCover: false,
      audioStatus: "processing",
    });
    expect(read.status).toBe(200);
    expect(await episodeIn(read)).toEqual(episode);
  });

  test("needs no description", async () => {
    const service = await start();

    const episode = await episodeIn(await upload(service, { title: "Untold" }));

    expect(episode).toMatchObject({ title: "Untold", description: "" });
  });

  test("takes the text as a part with a media type of its own", async () => {
    const service = await start();
    const text = new Blob([JSON.stringify(FERRY)], { type: "application/json" });

    const response = await postEpisode(service, formOf({ episode: text, audio: mp3() }));

    expect(await episodeIn(response)).toMatchObject(FERRY);
  });

  const text = JSON.stringify(FERRY);
  const noAudio = new Uint8Array();

  test.each([
    ["no title", { episode: "{}", audio: mp3() }, "title"],
    ["an empty title", { episode: '{"title":""}', audio: mp3() }, "title"],
    ["a field the service does not know", { episode: text, audio: mp3(), show: "x" }, "show"],
    [
      "text that is not JSON",
      { episode: "The last ferry", audio: mp3() },
      "The episode field is not JSON.",
    ],
    ["no audio", { episode: text }, "audio"],
    ["audio sent as text", { episode: text, audio: "ID3" }, "audio"],
    ["empty audio", { episode: text, audio: mp3(noAudio) }, "audio"],
  ])("with %s is a 400 that says so and creates nothing", async (_, parts, named) => {
    const service = await start();

    const response = await postEpisode(service, formOf(parts));

    expect(response.status).toBe(400);
    expect((await problemIn(response)).detail).toContain(named);
    expect(service.writes()).toEqual([]);
  });

  test("with audio that is not MP3 is a 415", async () => {
    const service = await start();

    const response = await upload(service, FERRY, new Blob(["RIFF"], { type: "audio/wav" }));

    expect(response.status).toBe(415);
    expect((await problemIn(response)).detail).toContain("audio/mpeg");
    expect(service.writes()).toEqual([]);
  });

  test("with a body that is not a form is a 415", async () => {
    const service = await start();

    const response = await postEpisode(service, text);

    expect(response.status).toBe(415);
    expect((await problemIn(response)).detail).toContain("multipart/form-data");
  });

  test("with a form that is cut short is a 400", async () => {
    const service = await start();

    const response = await fetch(`${service.url}/episodes`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${ANA}`,
        "content-type": "multipart/form-data; boundary=cut",
      },
      body: '--cut\r\nContent-Disposition: form-data; name="episode"\r\n\r\n{',
    });

    expect(response.status).toBe(400);
    expect((await problemIn(response)).detail).toContain("multipart/form-data");
  });
});

describe("an upload among the applied writes", () => {
  test("carries the text and a digest of the audio", async () => {
    const service = await start();

    const { id } = await episodeIn(await upload(service));

    expect(service.writes()).toEqual([
      {
        operation: "createEpisode",
        token: ANA,
        id,
        content: { ...FERRY, audioSha256: FERRY_AUDIO_SHA256 },
      },
    ]);
  });

  test("is a duplicate when the title, description and audio are those of an earlier one", async () => {
    const service = await start();

    await upload(service);
    const second = await episodeIn(await upload(service));

    expect(service.duplicates().map((write) => write.id)).toEqual([second.id]);
  });

  test("is no duplicate with other audio, other text or another account", async () => {
    const service = await start();
    const otherAudio = Uint8Array.from([...FERRY_AUDIO, 0]);

    await upload(service);
    await upload(service, FERRY, mp3(otherAudio));
    await upload(service, { ...FERRY, title: "The first ferry" });
    await upload(service, FERRY, mp3(), BEN);

    expect(service.writes()).toHaveLength(4);
    expect(service.duplicates()).toEqual([]);
  });
});
