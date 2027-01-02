import { demoHandler } from '../../site-demo';
export async function POST(req: Request) {
  try {
    const body = await req.text();
    if (body.length > 4096) return new Response(null, { status: 413 });
    return Response.json(
      await demoHandler().receive(body, req.headers.get('onleash-signature') ?? ''),
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return new Response(null, { status: 403 });
  }
}
