import { createRequestSchema, listQuerySchema } from "@/lib/validation";
import { parseBody, parseQuery, readJson, routes } from "@/server/http";
import { createReturn, listReturns } from "@/server/returns";

export const { GET, POST, PUT, PATCH, DELETE } = routes({
  // GET /api/returns?q=&status=&reason=&sort=&order=&page=&pageSize=
  GET: async (request) => {
    const query = parseQuery(listQuerySchema, new URL(request.url).searchParams);
    return Response.json(await listReturns(query));
  },

  // POST /api/returns
  POST: async (request) => {
    const input = parseBody(createRequestSchema, await readJson(request));
    const created = await createReturn(input);
    return Response.json({ data: created }, { status: 201, headers: { Location: `/api/returns/${created.reference}` } });
  },
});
