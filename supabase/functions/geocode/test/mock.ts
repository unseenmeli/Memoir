type Ctx = { userClaims?: { id: string }; supabaseAdmin: { rpc: (name: string, args?: Record<string, unknown>) => Promise<{data: any; error: any}> } }
export function withSupabase(_options: unknown, handler: (req: Request, ctx: Ctx) => Promise<Response>) {
  return (req: Request) => handler(req, (globalThis as unknown as { testCtx: Ctx }).testCtx)
}
