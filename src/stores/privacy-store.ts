import { create } from 'zustand'

export type RecordClass = 'saved' | 'history' | 'diagnostics' | 'preferences'

export type RetentionPolicy = {
  history: {
    enabled: boolean
    retainDays: number | null
    storeAnswerText: boolean
  }
  diagnostics: {
    enabled: boolean
    retainDays: number
    maxRecords: number
  }
  suggestions: {
    personalizedFromSaved: boolean
  }
}

export type RecordClassDescription = {
  id: RecordClass
  name: string
  description: string
  location: string
  whatItHolds: string
  deletionSemantics: string
}

export type RecordClassInspection = {
  count: number
  oldestAt: number | null
  newestAt: number | null
  sizeBytes: number
}

export type PrivacyInspectionResult = {
  classes: Record<RecordClass, RecordClassInspection>
  totalSizeBytes: number
  policy: RetentionPolicy
}

interface PrivacyState {
  policy: RetentionPolicy | null
  descriptions: Record<RecordClass, RecordClassDescription> | null
  inspection: PrivacyInspectionResult | null
  isLoading: boolean
  isSaving: boolean
  isApplying: boolean
  actionStatus: string | null
  error: string | null

  load: () => Promise<void>
  updatePolicy: (patch: Partial<RetentionPolicy>) => Promise<void>
  applyRetentionNow: () => Promise<void>
  deleteHistory: () => Promise<void>
  deleteDiagnostics: () => Promise<void>
  clearStatus: () => void
}

export const usePrivacyStore = create<PrivacyState>((set, get) => ({
  policy: null,
  descriptions: null,
  inspection: null,
  isLoading: false,
  isSaving: false,
  isApplying: false,
  actionStatus: null,
  error: null,

  clearStatus: () => set({ actionStatus: null, error: null }),

  load: async () => {
    set({ isLoading: true, error: null })
    try {
      const [policyRes, inspectRes] = await Promise.all([
        fetch('/api/privacy/policy'),
        fetch('/api/privacy/inspect'),
      ])

      if (!policyRes.ok || !inspectRes.ok) {
        throw new Error('Failed to load privacy settings')
      }

      const policyData = (await policyRes.json()) as {
        policy: RetentionPolicy
        descriptions: Record<RecordClass, RecordClassDescription>
      }
      const inspectData = (await inspectRes.json()) as PrivacyInspectionResult

      set({
        policy: policyData.policy,
        descriptions: policyData.descriptions,
        inspection: inspectData,
        isLoading: false,
      })
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : 'Failed to load privacy data',
        isLoading: false,
      })
    }
  },

  updatePolicy: async (patch: Partial<RetentionPolicy>) => {
    set({ isSaving: true, error: null })
    try {
      const current = get().policy
      const merged: Partial<RetentionPolicy> = {
        history: { ...(current?.history ?? { enabled: true, retainDays: 90, storeAnswerText: true }), ...(patch.history ?? {}) },
        diagnostics: { ...(current?.diagnostics ?? { enabled: true, retainDays: 14, maxRecords: 2000 }), ...(patch.diagnostics ?? {}) },
        suggestions: { ...(current?.suggestions ?? { personalizedFromSaved: true }), ...(patch.suggestions ?? {}) },
      }

      const res = await fetch('/api/privacy/policy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(merged),
      })

      if (!res.ok) {
        throw new Error('Failed to update retention policy')
      }

      const data = (await res.json()) as { policy: RetentionPolicy }
      set({ policy: data.policy, isSaving: false, actionStatus: 'Retention policy saved.' })
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : 'Failed to save policy',
        isSaving: false,
      })
    }
  },

  applyRetentionNow: async () => {
    set({ isApplying: true, error: null, actionStatus: null })
    try {
      const res = await fetch('/api/privacy/apply', { method: 'POST' })
      if (!res.ok) throw new Error('Failed to apply retention policy')
      const data = (await res.json()) as {
        applied: boolean
        result: {
          deletedQueryRecords: number
          deletedSearchHistory: number
          blankedDiagnosticsRecords: number
          deletedTelemetry: number
        }
      }

      await get().load()
      const { deletedQueryRecords, deletedSearchHistory, blankedDiagnosticsRecords, deletedTelemetry } = data.result
      set({
        isApplying: false,
        actionStatus: `Applied retention: removed ${deletedQueryRecords + deletedSearchHistory} expired queries, blanked ${blankedDiagnosticsRecords} diagnostics, and cleared ${deletedTelemetry} telemetry records.`,
      })
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : 'Retention execution failed',
        isApplying: false,
      })
    }
  },

  deleteHistory: async () => {
    set({ error: null, actionStatus: null })
    try {
      const res = await fetch('/api/privacy/history?confirm=1', { method: 'DELETE' })
      if (!res.ok) throw new Error('Failed to delete query history')
      await get().load()
      set({ actionStatus: 'Search and query history successfully cleared.' })
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Deletion failed' })
    }
  },

  deleteDiagnostics: async () => {
    set({ error: null, actionStatus: null })
    try {
      const res = await fetch('/api/privacy/diagnostics?confirm=1', { method: 'DELETE' })
      if (!res.ok) throw new Error('Failed to clear operational diagnostics')
      await get().load()
      set({ actionStatus: 'Diagnostics columns blanked and telemetry cleared.' })
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Diagnostics clearing failed' })
    }
  },
}))
