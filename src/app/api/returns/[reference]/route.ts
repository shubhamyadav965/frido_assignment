import { updateRequestSchema } from "@/lib/validation";
import { handle, parseBody, readJson } from "@/server/http";
import { getReturn, removeReturn, updateReturn } from "@/server/returns";

type Ctx = RouteContext<"/api/returns/[reference]">;

// GET /api/returns/RD-000001: the request with its notes and status history.
export const GET = handle<Ctx>(async (_request, ctx) => {
  const { reference } = await ctx.params;
  return Response.json({ data: await getReturn(reference) });
});

// PATCH /api/returns/RD-000001: correct details while the request is undecided.
export const PATCH = handle<Ctx>(async (request, ctx) => {
  const { reference } = await ctx.params;
  const input = parseBody(updateRequestSchema, await readJson(request));
  return Response.json({ data: await updateReturn(reference, input) });
});

// DELETE /api/returns/RD-000001: take it off the desk (soft delete).
export const DELETE = handle<Ctx>(async (_request, ctx) => {
  const { reference } = await ctx.params;
  await removeReturn(reference);
  return new Response(null, { status: 204 });
});
