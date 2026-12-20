import { z } from "zod";
import type { HostView } from "@aclx/core";
const identity = z.record(z.string(), z.string());
export interface AppDeps {
  list(project: string, signal: AbortSignal): Promise<string[]>;
  project(key: string, signal: AbortSignal): Promise<z.output<typeof identity>>;
  channel(account: string, signal: AbortSignal): Promise<z.output<typeof identity>>;
  create(
    issue: { project: string; title: string; description?: string | undefined; priority: string },
    requestId: string,
    signal: AbortSignal,
  ): Promise<{ key: string } | undefined>;
  receipt(
    requestId: string,
    candidate: string,
    signal: AbortSignal,
  ): Promise<"linked" | "unverified">;
  upload(
    file: AsyncIterable<Uint8Array>,
    metadata: { title: string; madeForKids: boolean; privacy: string },
    ref: string,
    signal: AbortSignal,
  ): Promise<string>;
  verifiedVideo(ref: string, signal: AbortSignal): Promise<string | undefined>;
  owns(video: string, signal: AbortSignal): Promise<boolean>;
  thumbnail(video: string, image: Uint8Array, signal: AbortSignal): Promise<boolean>;
  verifyInsertion(
    video: string,
    playlist: string,
    signal: AbortSignal,
  ): Promise<"final_rollback" | "unknown">;
  insert(video: string, playlist: string, signal: AbortSignal): Promise<"created" | "lost">;
  currency: unknown;
  rotateLocalValue(secret: string, signal: AbortSignal): Promise<boolean>;
}
declare function connect(view: HostView): AppDeps;
export default function build(view: HostView): AppDeps {
  return connect(view);
}
