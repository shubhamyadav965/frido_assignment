import { transitionSchema } from "@/lib/validation";
import { parseBody, readJson, routes } from "@/server/http";
import { transitionReturn } from "@/server/returns";

// A transition is a command with its own rules, so it gets its own resource
// instead of being a status field anyone can PATCH.
export const { GET, POST, PUT, PATCH, DELETE } = routes<RouteContext<"/api/returns/[reference]/transitions">>({
  // POST /api/returns/RD-000001/transitions  { "status": "approved", "resolution": "refund", "refundAmount": 499 }
  POST: async (request, ctx) => {
    const { reference } = await ctx.params;
    const input = parseBody(transitionSchema, await readJson(request));
    return Response.json({ data: await transitionReturn(reference, input) });
  },
});
