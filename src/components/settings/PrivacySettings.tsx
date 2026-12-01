import { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import {
  usePrivacyStore,
  type RecordClass,
} from '@/stores/privacy-store'
import {
  ShieldCheck,
  Trash2,
  Download,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  HardDrive,
} from 'lucide-react'

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function PrivacySettings() {
  const {
    policy,
    descriptions,
    inspection,
    isLoading,
    isSaving,
    isApplying,
    actionStatus,
    error,
    load,
    updatePolicy,
    applyRetentionNow,
    deleteHistory,
    deleteDiagnostics,
    clearStatus,
  } = usePrivacyStore()

  const [confirmHistory, setConfirmHistory] = useState(false)
  const [confirmDiagnostics, setConfirmDiagnostics] = useState(false)

  useEffect(() => {
    void load()
  }, [load])

  if (isLoading && !policy) {
    return (
      <Card className="border-border/60">
        <CardContent className="p-4 text-xs text-muted-foreground">
          Loading privacy and retention settings…
        </CardContent>
      </Card>
    )
  }

  const desc = (cls: RecordClass) => descriptions?.[cls]
  const count = (cls: RecordClass) => inspection?.classes?.[cls]?.count ?? 0
  const size = (cls: RecordClass) => formatBytes(inspection?.classes?.[cls]?.sizeBytes ?? 0)

  const handleApplyNow = async () => {
    await applyRetentionNow()
  }

  const handleDeleteHistory = async () => {
    if (!confirmHistory) {
      setConfirmHistory(true)
      return
    }
    await deleteHistory()
    setConfirmHistory(false)
  }

  const handleDeleteDiagnostics = async () => {
    if (!confirmDiagnostics) {
      setConfirmDiagnostics(true)
      return
    }
    await deleteDiagnostics()
    setConfirmDiagnostics(false)
  }

  return (
    <div className="space-y-4 pt-2">
      <Card className="border-border/60">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <ShieldCheck className="size-3.5 text-primary" />
              Privacy & data retention
            </CardTitle>
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <HardDrive className="size-3" />
              <span>Total stored: {formatBytes(inspection?.totalSizeBytes ?? 0)}</span>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border/40 bg-muted/20 p-2.5">
            <div className="text-[11px] leading-relaxed text-muted-foreground">
              Data stays on this computer. Automatic retention runs hourly to prune expired history and traces according to your policies.
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleApplyNow()}
              disabled={isApplying || isSaving}
              className="shrink-0 gap-1.5 text-xs"
            >
              <RefreshCw className={`size-3.5 ${isApplying ? 'animate-spin' : ''}`} />
              {isApplying ? 'Applying…' : 'Apply retention now'}
            </Button>
          </div>

          {actionStatus && (
            <div className="flex items-center justify-between rounded-lg border border-primary/20 bg-primary/5 p-2 text-[11px] text-primary">
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="size-3.5 shrink-0" />
                <span>{actionStatus}</span>
              </div>
              <button onClick={clearStatus} className="text-[10px] opacity-70 hover:opacity-100">Dismiss</button>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-1.5 rounded-lg border border-destructive/20 bg-destructive/5 p-2 text-[11px] text-destructive">
              <AlertCircle className="size-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* 1. Saved Knowledge */}
          <div className="space-y-1.5 rounded-lg border border-border/50 p-3">
            <div className="flex items-center justify-between">
              <div className="font-medium text-xs text-foreground">
                {desc('saved')?.name ?? 'Collections & Saved Knowledge'}
              </div>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                {count('saved')} items • {size('saved')}
              </span>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {desc('saved')?.description}
            </p>
            <p className="text-[10px] text-muted-foreground/80">
              {desc('saved')?.deletionSemantics}
            </p>
          </div>

          {/* 2. Search & Query History */}
          <div className="space-y-2.5 rounded-lg border border-border/50 p-3">
            <div className="flex items-center justify-between">
              <div className="font-medium text-xs text-foreground">
                {desc('history')?.name ?? 'Search & Query History'}
              </div>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                {count('history')} records • {size('history')}
              </span>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {desc('history')?.description}
            </p>

            {policy && (
              <div className="space-y-2 border-t border-border/40 pt-2 text-xs">
                <div className="flex items-center justify-between">
                  <label htmlFor="history-enabled" className="text-[11px] text-foreground cursor-pointer">
                    Enable query history
                  </label>
                  <input
                    id="history-enabled"
                    type="checkbox"
                    checked={policy.history.enabled}
                    onChange={(e) => void updatePolicy({ history: { ...policy.history, enabled: e.target.checked } })}
                    className="size-3.5 cursor-pointer accent-primary"
                  />
                </div>

                {policy.history.enabled && (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-muted-foreground">Retain history for</span>
                      <select
                        value={policy.history.retainDays === null ? 'null' : String(policy.history.retainDays)}
                        onChange={(e) => {
                          const val = e.target.value === 'null' ? null : parseInt(e.target.value, 10)
                          void updatePolicy({ history: { ...policy.history, retainDays: val } })
                        }}
                        className="rounded border border-border/60 bg-background px-2 py-1 text-[11px]"
                      >
                        <option value="30">30 days</option>
                        <option value="90">90 days (default)</option>
                        <option value="180">180 days</option>
                        <option value="365">1 year</option>
                        <option value="null">Indefinitely</option>
                      </select>
                    </div>

                    <div className="flex items-center justify-between">
                      <label htmlFor="history-answer-text" className="text-[11px] text-foreground cursor-pointer">
                        Store synthesized answer text
                      </label>
                      <input
                        id="history-answer-text"
                        type="checkbox"
                        checked={policy.history.storeAnswerText}
                        onChange={(e) => void updatePolicy({ history: { ...policy.history, storeAnswerText: e.target.checked } })}
                        className="size-3.5 cursor-pointer accent-primary"
                      />
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-border/40 pt-2">
              <a
                href="/api/privacy/export?class=history"
                download="keepindex-history-export.json"
                className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
              >
                <Download className="size-3" /> Export history (JSON)
              </a>
              <Button
                variant={confirmHistory ? 'destructive' : 'ghost'}
                size="sm"
                onClick={() => void handleDeleteHistory()}
                className="h-6 text-[10px] gap-1"
              >
                <Trash2 className="size-3" />
                {confirmHistory ? 'Confirm delete history' : 'Clear history'}
              </Button>
            </div>
            <p className="text-[10px] text-muted-foreground/80">
              {desc('history')?.deletionSemantics}
            </p>
          </div>

          {/* 3. Operational Diagnostics */}
          <div className="space-y-2.5 rounded-lg border border-border/50 p-3">
            <div className="flex items-center justify-between">
              <div className="font-medium text-xs text-foreground">
                {desc('diagnostics')?.name ?? 'Operational Diagnostics & Traces'}
              </div>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                {count('diagnostics')} traces • {size('diagnostics')}
              </span>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {desc('diagnostics')?.description}
            </p>
            <div className="rounded bg-muted/40 p-2 text-[10px] text-muted-foreground">
              Authentication tokens, API keys, and secret parameters are stripped by construction before diagnostics or telemetry are written.
            </div>

            {policy && (
              <div className="space-y-2 border-t border-border/40 pt-2 text-xs">
                <div className="flex items-center justify-between">
                  <label htmlFor="diag-enabled" className="text-[11px] text-foreground cursor-pointer">
                    Enable diagnostics logging
                  </label>
                  <input
                    id="diag-enabled"
                    type="checkbox"
                    checked={policy.diagnostics.enabled}
                    onChange={(e) => void updatePolicy({ diagnostics: { ...policy.diagnostics, enabled: e.target.checked } })}
                    className="size-3.5 cursor-pointer accent-primary"
                  />
                </div>

                {policy.diagnostics.enabled && (
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div>
                      <label className="text-[10px] text-muted-foreground block mb-1">Retention window</label>
                      <select
                        value={String(policy.diagnostics.retainDays)}
                        onChange={(e) => void updatePolicy({ diagnostics: { ...policy.diagnostics, retainDays: parseInt(e.target.value, 10) } })}
                        className="w-full rounded border border-border/60 bg-background px-2 py-1 text-[11px]"
                      >
                        <option value="7">7 days</option>
                        <option value="14">14 days (default)</option>
                        <option value="30">30 days</option>
                        <option value="90">90 days</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[10px] text-muted-foreground block mb-1">Max records cap</label>
                      <select
                        value={String(policy.diagnostics.maxRecords)}
                        onChange={(e) => void updatePolicy({ diagnostics: { ...policy.diagnostics, maxRecords: parseInt(e.target.value, 10) } })}
                        className="w-full rounded border border-border/60 bg-background px-2 py-1 text-[11px]"
                      >
                        <option value="500">500 records</option>
                        <option value="1000">1,000 records</option>
                        <option value="2000">2,000 records (default)</option>
                        <option value="5000">5,000 records</option>
                      </select>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-border/40 pt-2">
              <a
                href="/api/privacy/export?class=diagnostics"
                download="keepindex-diagnostics-export.json"
                className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
              >
                <Download className="size-3" /> Export diagnostics (JSON)
              </a>
              <Button
                variant={confirmDiagnostics ? 'destructive' : 'ghost'}
                size="sm"
                onClick={() => void handleDeleteDiagnostics()}
                className="h-6 text-[10px] gap-1"
              >
                <Trash2 className="size-3" />
                {confirmDiagnostics ? 'Confirm delete diagnostics' : 'Clear diagnostics'}
              </Button>
            </div>
            <p className="text-[10px] text-muted-foreground/80">
              {desc('diagnostics')?.deletionSemantics}
            </p>
          </div>

          {/* 4. Preferences */}
          <div className="space-y-2 rounded-lg border border-border/50 p-3">
            <div className="flex items-center justify-between">
              <div className="font-medium text-xs text-foreground">
                {desc('preferences')?.name ?? 'Settings & Preferences'}
              </div>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                {count('preferences')} entries • {size('preferences')}
              </span>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {desc('preferences')?.description}
            </p>

            {policy && (
              <div className="flex items-center justify-between border-t border-border/40 pt-2">
                <label htmlFor="suggestions-pref" className="text-[11px] text-foreground cursor-pointer">
                  Personalize query suggestions from saved knowledge
                </label>
                <input
                  id="suggestions-pref"
                  type="checkbox"
                  checked={policy.suggestions.personalizedFromSaved}
                  onChange={(e) => void updatePolicy({ suggestions: { personalizedFromSaved: e.target.checked } })}
                  className="size-3.5 cursor-pointer accent-primary"
                />
              </div>
            )}
            <p className="text-[10px] text-muted-foreground/80">
              {desc('preferences')?.deletionSemantics}
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
