import { noteSchema } from "@/lib/validation";
import { parseBody, readJson, routes } from "@/server/http";
import { addNote } from "@/server/returns";

// Notes are append-only: only POST is supported, and the database rejects
// UPDATE and DELETE on request_notes as well.
export const { GET, POST, PUT, PATCH, DELETE } = routes<RouteContext<"/api/returns/[reference]/notes">>({
  // POST /api/returns/RD-000001/notes  { "author": "...", "body": "..." }
  POST: async (request, ctx) => {
    const { reference } = await ctx.params;
    const input = parseBody(noteSchema, await readJson(request));
    return Response.json({ data: await addNote(reference, input) }, { status: 201 });
  },
});
