import { noteSchema } from "@/lib/validation";
import { handle, parseBody, readJson } from "@/server/http";
import { addNote } from "@/server/returns";

// POST /api/returns/RD-000001/notes  { "author": "...", "body": "..." }
// Notes are append-only: there is deliberately no PUT, PATCH or DELETE.
export const POST = handle<RouteContext<"/api/returns/[reference]/notes">>(async (request, ctx) => {
  const { reference } = await ctx.params;
  const input = parseBody(noteSchema, await readJson(request));
  return Response.json({ data: await addNote(reference, input) }, { status: 201 });
});
