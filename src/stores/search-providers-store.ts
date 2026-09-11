import { create } from 'zustand'
import type {
  ProviderCheckResult,
  ProviderConfig,
  ProviderDescription,
} from '../../server/providers/contract'

export type CheckResultWithTime = ProviderCheckResult & { at: number }

export interface SearchProvidersState {
  providers: ProviderDescription[]
  loading: boolean
  error: string | null
  usage: Record<string, unknown> | null
  checking: Record<string, boolean>
  checkResults: Record<string, CheckResultWithTime>

  load: () => Promise<void>
  update: (id: string, patch: Partial<ProviderConfig>) => Promise<void>
  check: (id: string) => Promise<ProviderCheckResult>
  fetchUsage: () => Promise<void>
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json', ...(init.headers ?? {}) } : init?.headers,
  })
  const data = (await response.json().catch(() => ({}))) as T & { error?: string }
  if (!response.ok) {
    throw new Error(data.error ?? `Request failed (${response.status})`)
  }
  return data
}

export const useSearchProvidersStore = create<SearchProvidersState>()((set) => ({
  providers: [],
  loading: false,
  error: null,
  usage: null,
  checking: {},
  checkResults: {},

  load: async () => {
    set({ loading: true, error: null })
    try {
      const data = await api<{ providers?: ProviderDescription[] } | ProviderDescription[]>('/api/search/providers')
      const list = Array.isArray(data) ? data : data.providers ?? []
      set({ providers: list, loading: false })
    } catch (error) {
      set({
        loading: false,
        error: error instanceof Error ? error.message : 'Failed to load search providers.',
      })
    }
  },

  update: async (id: string, patch: Partial<ProviderConfig>) => {
    try {
      const data = await api<{ provider?: ProviderDescription } | ProviderDescription>(
        `/api/search/providers/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }
      )
      const updated = 'provider' in data && data.provider ? data.provider : (data as ProviderDescription)
      set((state) => ({
        providers: state.providers.map((p) => (p.identity.id === id ? { ...p, ...updated } : p)),
      }))
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to update provider configuration.',
      })
      throw error
    }
  },

  check: async (id: string): Promise<ProviderCheckResult> => {
    set((state) => ({ checking: { ...state.checking, [id]: true } }))
    try {
      const result = await api<ProviderCheckResult>(`/api/search/providers/${encodeURIComponent(id)}/check`, {
        method: 'POST',
      })
      const checkWithTime: CheckResultWithTime = { ...result, at: Date.now() }
      set((state) => ({
        checking: { ...state.checking, [id]: false },
        checkResults: { ...state.checkResults, [id]: checkWithTime },
        providers: state.providers.map((p) =>
          p.identity.id === id
            ? {
                ...p,
                status: {
                  ...p.status,
                  lastCheck: checkWithTime,
                  state: result.ok ? 'ready' : (result.kind === 'missing-credentials' ? 'needs-credentials' : p.status.state),
                },
              }
            : p
        ),
      }))
      return result
    } catch (error) {
      const failedResult: ProviderCheckResult = {
        ok: false,
        kind: 'unavailable',
        detail: error instanceof Error ? error.message : 'Connection check failed.',
        latencyMs: 0,
      }
      set((state) => ({
        checking: { ...state.checking, [id]: false },
        checkResults: { ...state.checkResults, [id]: { ...failedResult, at: Date.now() } },
      }))
      return failedResult
    }
  },

  fetchUsage: async () => {
    try {
      const data = await api<Record<string, unknown>>('/api/search/providers/usage')
      set({ usage: data })
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to load provider usage metrics.',
      })
    }
  },
}))
