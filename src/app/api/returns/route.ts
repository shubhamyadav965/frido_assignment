import { createRequestSchema, listQuerySchema } from "@/lib/validation";
import { handle, parseBody, parseQuery, readJson } from "@/server/http";
import { createReturn, listReturns } from "@/server/returns";

// GET /api/returns?q=&status=&reason=&sort=&order=&page=&pageSize=
export const GET = handle(async (request) => {
  const query = parseQuery(listQuerySchema, new URL(request.url).searchParams);
  return Response.json(await listReturns(query));
});

// POST /api/returns
export const POST = handle(async (request) => {
  const input = parseBody(createRequestSchema, await readJson(request));
  const created = await createReturn(input);
  return Response.json({ data: created }, { status: 201, headers: { Location: `/api/returns/${created.reference}` } });
});
