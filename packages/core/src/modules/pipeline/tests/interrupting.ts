import type { Interrupt } from "../../host/host.ts";

export type Send = (signal: Interrupt) => void;

export function terminal() {
  let deliver: Send | undefined;
  return {
    interrupts: (send: Send) => {
      deliver = send;
    },
    send: (signal: Interrupt) => {
      if (deliver === undefined) throw new Error("Expected a Run that listens for Interrupts");
      deliver(signal);
    },
  };
}

export function interruptedDuring(work: (send: Send) => unknown) {
  const { interrupts, send } = terminal();
  return { interrupts, stage: () => work(send) };
}
