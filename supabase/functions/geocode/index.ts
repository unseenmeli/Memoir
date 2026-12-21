import { withSupabase } from 'npm:@supabase/server'

const fail = (message: string, status = 503) => Response.json({ error: message }, { status })
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
type Result = { status: string; data?: unknown }

export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    if (ctx.userClaims?.id == null) return fail('Not signed in.', 401)
    if (req.method === 'POST') {
      const body = await req.json().catch(() => null) as Record<string, unknown> | null
      if (body == null || typeof body !== 'object') return fail('Invalid request.', 400)
      const kind = body.kind
      const query: string | null = null
      let lat: number | null = null
      let lon: number | null = null
      if (kind === 'reverse' && typeof body.lat === 'number' && typeof body.lon === 'number') {
        lat = body.lat; lon = body.lon
        if (Number.isFinite(lat) === false || Number.isFinite(lon) === false || lat < -90 || lat > 90 || lon < -180 || lon > 180) return fail('Invalid coordinates.', 400)
      } else if (kind !== 'status') {
        return fail('Invalid request.', 400)
      }
      const admin = ctx.supabaseAdmin
      const args = { p_kind: kind, p_query: query, p_lat: lat, p_lon: lon }
      const deadline = Date.now() + 11000
      while (Date.now() < deadline && req.signal.aborted === false) {
        const cached = await admin.rpc('geocode_cached', args)
        if (cached.error || cached.data == null) return fail('Geocoding unavailable.')
        const result = cached.data as Result
        if (kind === 'status') return Response.json({ enabled: result.status !== 'disabled' })
        if (result.status === 'disabled') return fail('Geocoding disabled.')
        if (result.status === 'hit') return Response.json(result.data)
        const claim = await admin.rpc('geocode_claim')
        if (claim.error) return fail('Geocoding unavailable.')
        if (claim.data) {
          // Never retry the same token, including after a network error.
          const run = await admin.rpc('geocode_run', { ...args, p_token: claim.data })
          if (run.error || run.data == null) return fail('Geocoding unavailable.')
          const reply = run.data as Result
          if (reply.status === 'hit') return Response.json(reply.data)
          if (reply.status !== 'busy' && reply.status !== 'expired') return fail('Geocoding unavailable.')
        }
        await pause(700 + Math.floor(Math.random() * 300))
      }
      return fail('Geocoding busy. Try again.', 429)
    }
    return fail('Method not allowed.', 405)
  }),
}
