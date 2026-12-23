const CUES = [
  { from: "00:00:00.000", to: "00:00:04.000", line: "Welcome back. Thank you for listening." },
  { from: "00:00:04.000", to: "00:00:09.000", line: "Today we take our time with one story." },
  { from: "00:00:09.000", to: "00:00:13.000", line: "That is all for now. Until next time." },
];

export const TRANSCRIPTS = {
  text: {
    mediaType: "text/plain; charset=utf-8",
    body: `${CUES.map(({ line }) => line).join("\n")}\n`,
  },
  vtt: {
    mediaType: "text/vtt; charset=utf-8",
    body: `WEBVTT\n\n${CUES.map(({ from, to, line }) => `${from} --> ${to}\n${line}\n`).join("\n")}`,
  },
};
