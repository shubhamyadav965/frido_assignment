import { updateRequestSchema } from "@/lib/validation";
import { parseBody, readJson, routes } from "@/server/http";
import { getReturn, removeReturn, updateReturn } from "@/server/returns";

export const { GET, POST, PUT, PATCH, DELETE } = routes<RouteContext<"/api/returns/[reference]">>({
  // GET /api/returns/RD-000001: the request with its notes and status history.
  GET: async (_request, ctx) => {
    const { reference } = await ctx.params;
    return Response.json({ data: await getReturn(reference) });
  },

  // PATCH /api/returns/RD-000001: correct details while the request is undecided.
  PATCH: async (request, ctx) => {
    const { reference } = await ctx.params;
    const input = parseBody(updateRequestSchema, await readJson(request));
    return Response.json({ data: await updateReturn(reference, input) });
  },

  // DELETE /api/returns/RD-000001: take it off the desk (soft delete).
  DELETE: async (_request, ctx) => {
    const { reference } = await ctx.params;
    await removeReturn(reference);
    return new Response(null, { status: 204 });
  },
});
