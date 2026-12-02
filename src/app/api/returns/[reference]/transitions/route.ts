import { transitionSchema } from "@/lib/validation";
import { handle, parseBody, readJson } from "@/server/http";
import { transitionReturn } from "@/server/returns";

// POST /api/returns/RD-000001/transitions  { "status": "approved", "resolution": "refund", "refundAmount": 499 }
// A transition is a command with its own rules, so it gets its own resource
// instead of being a field anyone can PATCH.
export const POST = handle<RouteContext<"/api/returns/[reference]/transitions">>(async (request, ctx) => {
  const { reference } = await ctx.params;
  const input = parseBody(transitionSchema, await readJson(request));
  return Response.json({ data: await transitionReturn(reference, input) });
});
