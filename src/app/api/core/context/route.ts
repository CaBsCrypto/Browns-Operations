import { apiError } from '@/lib/server/core-api'

// Explicit fail-closed deployment boundary. A real provider and PostgreSQL
// pool must be configured and verified before wiring createContextHandler.
// The test suite exercises the actual handler with isolated adapters.
export const dynamic = 'force-dynamic'
export async function GET():Promise<Response>{return apiError(503)}
