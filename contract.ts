import { defineRpcContract } from "@get-bb/plugin-sdk";
import * as z from "zod";
import { repliesSchema } from "./lib/replies";
import { annotationSchema, excerptSchema, idSchema } from "./lib/schema";

export const rpcContract = defineRpcContract({
  get: {
    input: z.object({ ids: z.array(idSchema).max(500) }),
    output: z.object({ annotations: z.array(annotationSchema) }),
  },
  save: { input: annotationSchema, output: z.object({ saved: z.literal(true) }) },
  startSideChat: {
    input: z.object({ sourceThreadId: z.string().min(1), excerpt: excerptSchema }),
    output: z.object({ threadId: z.string() }),
  },
  getReplies: { input: z.object({}), output: z.object({ replies: repliesSchema }) },
  saveReplies: { input: z.object({ replies: repliesSchema }), output: z.object({ saved: z.literal(true) }) },
});
