const mod = await import(`file://${Deno.cwd()}/supabase/functions/geocode/index.ts`)
const call = (body: unknown) => mod.default.fetch(new Request('http://localhost', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))
const ok = (value: boolean, message: string) => { if (value === false) throw new Error(message) }
function setup(steps: [string, unknown][], user = true) {
  const calls: { name: string; args: any }[] = []
  ;(globalThis as any).testCtx = { userClaims: user ? { id: 'u' } : null, supabaseAdmin: { rpc: async (name: string, args: any) => {
    calls.push({ name, args })
    const step = steps.shift()
    if (step == null || step[0] !== name) throw new Error(`unexpected ${name}`)
    return { data: step[1], error: null }
  } } }
  return calls
}
Deno.test('disabled status does not claim', async () => {
  const calls = setup([['geocode_cached', { status: 'disabled' }]])
  const r = await call({ kind: 'status' })
  ok(r.status === 200 && (await r.json()).enabled === false && calls.length === 1, 'status')
})
Deno.test('external search is rejected without an RPC', async () => {
  const calls = setup([])
  const r = await call({ kind: 'search', query: 'LA' })
  ok(r.status === 400 && calls.length === 0, 'search rejected')
})
Deno.test('reverse miss uses one claim', async () => {
  const calls = setup([['geocode_cached', { status: 'miss' }], ['geocode_claim', 'one'], ['geocode_run', { status: 'hit', data: { address: { country_code: 'ge' } } }]])
  const r = await call({ kind: 'reverse', lat: 41.7, lon: 44.8 })
  ok(r.status === 200 && (await r.json()).address.country_code === 'ge', 'reverse response')
  ok(calls[0].args.p_kind === 'reverse' && calls[2].args.p_token === 'one' && calls.length === 3, 'reverse flow')
})
Deno.test('reverse cache and invalid input', async () => {
  let calls = setup([['geocode_cached', { status: 'hit', data: { address: { country_code: 'ge' } } }]])
  let r = await call({ kind: 'reverse', lat: 41.7, lon: 44.8 })
  ok(r.status === 200 && (await r.json()).address.country_code === 'ge' && calls.length === 1, 'reverse')
  calls = setup([])
  r = await call({ kind: 'reverse', lat: 91, lon: 44 })
  ok(r.status === 400 && calls.length === 0, 'invalid')
})
Deno.test('expired claim is not reused', async () => {
  const calls = setup([['geocode_cached', { status: 'miss' }], ['geocode_claim', 'one'], ['geocode_run', { status: 'expired' }], ['geocode_cached', { status: 'miss' }], ['geocode_claim', 'two'], ['geocode_run', { status: 'hit', data: [] }]])
  const r = await call({ kind: 'reverse', lat: 41.7, lon: 44.8 })
  ok(r.status === 200 && calls[2].args.p_token === 'one' && calls[5].args.p_token === 'two', 'token reuse')
})
Deno.test('requires user', async () => {
  const calls = setup([], false)
  const r = await call({ kind: 'search', query: 'Paris' })
  ok(r.status === 401 && calls.length === 0, 'auth')
})
