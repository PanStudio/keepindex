import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  DollarSign,
  ExternalLink,
  Globe,
  Key,
  Loader2,
  RefreshCw,
  XCircle,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { useSearchProvidersStore } from '@/stores/search-providers-store'
import type {
  ProviderDescription,
  ProviderOrigin,
} from '../../../server/providers/contract'

function Toggle({ value, onChange, label }: { value: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!value)}
      className={cn('relative h-5 w-9 rounded-full transition-colors', value ? 'bg-primary' : 'bg-muted')}
      role="switch"
      aria-checked={value}
      aria-label={label}
    >
      <span className={cn('absolute left-0.5 top-0.5 size-4 rounded-full bg-white transition-transform', value ? 'translate-x-4' : 'translate-x-0')} />
    </button>
  )
}

function originBadge(origin: ProviderOrigin): { label: string; className: string } {
  switch (origin) {
    case 'self-hosted':
      return { label: 'Self-hosted', className: 'border-border bg-muted/60 text-muted-foreground' }
    case 'keyless':
      return { label: 'Free', className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' }
    case 'free-quota':
      return { label: 'Free quota', className: 'border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400' }
    case 'billable':
      return { label: 'Billable', className: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300' }
  }
}

function statusBadge(status: ProviderDescription['status']): { label: string; className: string } {
  switch (status.state) {
    case 'ready':
      return { label: 'Ready', className: 'text-emerald-600 dark:text-emerald-400 font-medium' }
    case 'disabled':
      return { label: 'Disabled', className: 'text-muted-foreground' }
    case 'needs-credentials':
      return { label: 'Needs credentials', className: 'text-amber-600 dark:text-amber-400 font-medium' }
    case 'circuit-open':
      return { label: 'Circuit open', className: 'text-destructive font-medium' }
    case 'budget-exceeded':
      return { label: 'Budget exceeded', className: 'text-destructive font-medium' }
    case 'unverified':
      return { label: 'Unverified', className: 'text-muted-foreground' }
  }
}

export function SearchProviderSettings() {
  const providers = useSearchProvidersStore((state) => state.providers)
  const loading = useSearchProvidersStore((state) => state.loading)
  const error = useSearchProvidersStore((state) => state.error)
  const checking = useSearchProvidersStore((state) => state.checking)
  const checkResults = useSearchProvidersStore((state) => state.checkResults)
  const load = useSearchProvidersStore((state) => state.load)
  const update = useSearchProvidersStore((state) => state.update)
  const check = useSearchProvidersStore((state) => state.check)

  const [showKeyedDisclosure, setShowKeyedDisclosure] = useState(false)
  const [secretDrafts, setSecretDrafts] = useState<Record<string, Record<string, string>>>({})

  useEffect(() => {
    void load()
  }, [load])

  const handleFreeOnlyPreset = async () => {
    for (const provider of providers) {
      if (provider.identity.origin === 'billable' && provider.config.enabled) {
        await update(provider.identity.id, { enabled: false })
      } else if ((provider.identity.origin === 'self-hosted' || provider.identity.origin === 'keyless') && !provider.config.enabled) {
        await update(provider.identity.id, { enabled: true })
      }
    }
  }

  const handleSaveSecret = async (providerId: string, fieldKey: string) => {
    const draft = secretDrafts[providerId]?.[fieldKey]
    if (draft === undefined) return
    await update(providerId, {
      secrets: { [fieldKey]: draft.trim() },
    })
    setSecretDrafts((prev) => ({
      ...prev,
      [providerId]: { ...(prev[providerId] ?? {}), [fieldKey]: '' },
    }))
  }

  const handleClearSecret = async (providerId: string, fieldKey: string) => {
    await update(providerId, {
      secrets: { [fieldKey]: '' },
    })
    setSecretDrafts((prev) => ({
      ...prev,
      [providerId]: { ...(prev[providerId] ?? {}), [fieldKey]: '' },
    }))
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Globe className="size-3.5 text-primary" /> Search providers
          </CardTitle>
          <Button
            variant="ghost"
            size="xs"
            disabled={loading}
            onClick={() => void load()}
            className="h-6 gap-1 text-[11px]"
          >
            <RefreshCw className={cn('size-3', loading && 'animate-spin')} /> Refresh
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/30 p-2.5">
          <div>
            <p className="font-medium text-foreground">Search Presets</p>
            <p className="text-[11px] text-muted-foreground">Quickly toggle between free-only and paid vendor search.</p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="xs"
              onClick={() => void handleFreeOnlyPreset()}
              className="h-7 text-[11px]"
            >
              Free search only
            </Button>
            <Button
              variant="outline"
              size="xs"
              onClick={() => setShowKeyedDisclosure(!showKeyedDisclosure)}
              className="h-7 gap-1 text-[11px]"
            >
              <Key className="size-3 text-amber-500" />
              Add a keyed provider
            </Button>
          </div>
        </div>

        {showKeyedDisclosure && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-foreground space-y-1.5">
            <div className="flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-300">
              <DollarSign className="size-3.5" />
              Keyed search provider configuration
            </div>
            <p className="text-muted-foreground">
              To enable Brave Search, enter an active subscription token from the Brave Search dashboard.
              Brave Search requires a card on file (even for the initial $5 monthly credit).
              Secrets are stored encrypted on your computer and are never displayed in the interface.
            </p>
          </div>
        )}

        {error && (
          <div className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
            <AlertTriangle className="size-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {providers.length === 0 && !loading && (
          <p className="text-center italic text-muted-foreground py-4">No search providers registered.</p>
        )}

        <div className="space-y-3">
          {providers.map((provider) => {
            const origin = originBadge(provider.identity.origin)
            const status = statusBadge(provider.status)
            const isChecking = checking[provider.identity.id]
            const checkResult = checkResults[provider.identity.id] ?? provider.status.lastCheck

            return (
              <div
                key={provider.identity.id}
                className="rounded-xl border border-border/70 bg-card p-3.5 space-y-3 shadow-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/45 pb-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground text-sm">
                      {provider.identity.label}
                    </span>
                    <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-medium', origin.className)}>
                      {origin.label}
                    </span>
                    <span className={cn('text-[11px]', status.className)}>
                      · {status.label}
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span>Priority</span>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={provider.config.priority}
                        onChange={(e) => {
                          const val = parseInt(e.target.value, 10)
                          if (!Number.isNaN(val)) {
                            void update(provider.identity.id, { priority: val })
                          }
                        }}
                        className="w-12 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-center text-xs"
                        aria-label={`Priority for ${provider.identity.label}`}
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-muted-foreground">
                        {provider.config.enabled ? 'Enabled' : 'Disabled'}
                      </span>
                      <Toggle
                        value={provider.config.enabled}
                        onChange={(enabled) => void update(provider.identity.id, { enabled })}
                        label={`Toggle ${provider.identity.label}`}
                      />
                    </div>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  {provider.configFields.map((field) => {
                    const hasSecret = provider.config.hasSecrets[field.key]
                    const currentDraft = secretDrafts[provider.identity.id]?.[field.key] ?? ''

                    if (field.kind === 'secret') {
                      return (
                        <div key={field.key} className="space-y-1 sm:col-span-2">
                          <div className="flex items-center justify-between">
                            <label className="text-[11px] font-medium text-muted-foreground">
                              {field.label} {field.required && <span className="text-destructive">*</span>}
                            </label>
                            {hasSecret && (
                              <div className="flex items-center gap-2">
                                <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                                  Configured
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleClearSecret(provider.identity.id, field.key)}
                                  className="text-[10px] text-destructive hover:underline"
                                >
                                  Clear
                                </button>
                              </div>
                            )}
                          </div>
                          <div className="flex gap-2">
                            <Input
                              type="password"
                              placeholder={hasSecret ? '••••••••••••••••' : 'Enter secret value'}
                              value={currentDraft}
                              onChange={(e) => {
                                const val = e.target.value
                                setSecretDrafts((prev) => ({
                                  ...prev,
                                  [provider.identity.id]: {
                                    ...(prev[provider.identity.id] ?? {}),
                                    [field.key]: val,
                                  },
                                }))
                              }}
                              className="h-8 text-xs font-mono"
                              aria-label={field.label}
                            />
                            {currentDraft.trim() && (
                              <Button
                                size="xs"
                                onClick={() => void handleSaveSecret(provider.identity.id, field.key)}
                                className="h-8 text-xs"
                              >
                                Save
                              </Button>
                            )}
                          </div>
                          <p className="text-[10px] text-muted-foreground">{field.help}</p>
                        </div>
                      )
                    }

                    if (field.kind === 'select' && field.options) {
                      const currentValue = String(provider.config.settings[field.key] ?? field.default ?? '')
                      return (
                        <div key={field.key} className="space-y-1">
                          <label className="text-[11px] font-medium text-muted-foreground">{field.label}</label>
                          <select
                            value={currentValue}
                            onChange={(e) => {
                              void update(provider.identity.id, {
                                settings: {
                                  ...provider.config.settings,
                                  [field.key]: e.target.value,
                                },
                              })
                            }}
                            className="w-full rounded-lg border border-border bg-background p-1.5 text-xs"
                            aria-label={field.label}
                          >
                            {field.options.map((opt) => (
                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                          </select>
                          <p className="text-[10px] text-muted-foreground">{field.help}</p>
                        </div>
                      )
                    }

                    if (field.kind === 'number') {
                      const currentValue = Number(provider.config.settings[field.key] ?? field.default ?? 0)
                      return (
                        <div key={field.key} className="space-y-1">
                          <label className="text-[11px] font-medium text-muted-foreground">{field.label}</label>
                          <Input
                            type="number"
                            value={currentValue}
                            onChange={(e) => {
                              const num = parseFloat(e.target.value)
                              if (!Number.isNaN(num)) {
                                void update(provider.identity.id, {
                                  settings: {
                                    ...provider.config.settings,
                                    [field.key]: num,
                                  },
                                })
                              }
                            }}
                            className="h-8 text-xs font-mono"
                            aria-label={field.label}
                          />
                          <p className="text-[10px] text-muted-foreground">{field.help}</p>
                        </div>
                      )
                    }

                    const currentValue = String(provider.config.settings[field.key] ?? field.default ?? '')
                    return (
                      <div key={field.key} className="space-y-1">
                        <label className="text-[11px] font-medium text-muted-foreground">{field.label}</label>
                        <Input
                          type="text"
                          value={currentValue}
                          onChange={(e) => {
                            void update(provider.identity.id, {
                              settings: {
                                ...provider.config.settings,
                                [field.key]: e.target.value,
                              },
                            })
                          }}
                          className="h-8 text-xs"
                          aria-label={field.label}
                        />
                        <p className="text-[10px] text-muted-foreground">{field.help}</p>
                      </div>
                    )
                  })}
                </div>

                <div className="grid gap-2 border-t border-border/45 pt-2 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted-foreground">Daily request budget</label>
                    <Input
                      type="number"
                      placeholder="Unlimited"
                      value={provider.config.budgets.requestsPerDay ?? ''}
                      onChange={(e) => {
                        const val = e.target.value === '' ? null : parseInt(e.target.value, 10)
                        void update(provider.identity.id, {
                          budgets: {
                            ...provider.config.budgets,
                            requestsPerDay: val,
                          },
                        })
                      }}
                      className="h-7 text-xs font-mono"
                      aria-label="Daily request budget"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-muted-foreground">Monthly spend cap (USD)</label>
                    <Input
                      type="number"
                      step={0.5}
                      placeholder="Unlimited"
                      value={provider.config.budgets.monthlySpendUsd ?? ''}
                      onChange={(e) => {
                        const val = e.target.value === '' ? null : parseFloat(e.target.value)
                        void update(provider.identity.id, {
                          budgets: {
                            ...provider.config.budgets,
                            monthlySpendUsd: val,
                          },
                        })
                      }}
                      className="h-7 text-xs font-mono"
                      aria-label="Monthly spend cap"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/45 pt-2">
                  <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                    <span>Today: <strong className="text-foreground">{provider.usage.today.requests}</strong> req</span>
                    <span>Month: <strong className="text-foreground">{provider.usage.month.requests}</strong> req</span>
                    {provider.usage.month.estimatedCostUsd > 0 && (
                      <span>Est. spend: <strong className="text-foreground">${provider.usage.month.estimatedCostUsd.toFixed(2)}</strong></span>
                    )}
                  </div>

                  <Button
                    variant="outline"
                    size="xs"
                    disabled={isChecking}
                    onClick={() => void check(provider.identity.id)}
                    className="h-7 gap-1 text-[11px]"
                  >
                    {isChecking ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
                    Check connection
                  </Button>
                </div>

                {checkResult && (
                  <div
                    className={cn(
                      'rounded-lg border p-2 text-[11px] flex items-center justify-between gap-2',
                      checkResult.ok
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-destructive/30 bg-destructive/10 text-destructive'
                    )}
                  >
                    <div className="flex items-center gap-1.5">
                      {checkResult.ok ? <CheckCircle2 className="size-3.5 shrink-0" /> : <XCircle className="size-3.5 shrink-0" />}
                      <span>{checkResult.detail}</span>
                    </div>
                    <div className="flex items-center gap-2 text-[10px] font-mono shrink-0">
                      {checkResult.latencyMs > 0 && <span>{checkResult.latencyMs}ms</span>}
                      {checkResult.ok && checkResult.rate && checkResult.rate.remaining !== null && (
                        <span>Remaining: {checkResult.rate.remaining}</span>
                      )}
                    </div>
                  </div>
                )}

                <details className="text-[11px] text-muted-foreground">
                  <summary className="cursor-pointer font-medium hover:text-foreground">
                    Advanced specifications & documentation
                  </summary>
                  <div className="mt-2 space-y-1.5 rounded-lg border border-border/40 bg-muted/20 p-2 text-[10px]">
                    <div className="flex justify-between">
                      <span>Supported categories:</span>
                      <span className="font-mono text-foreground">{provider.capabilities.categories.join(', ')}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Max count per query:</span>
                      <span className="font-mono text-foreground">{provider.capabilities.maxCount}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Pagination support:</span>
                      <span className="font-mono text-foreground">
                        {provider.capabilities.pagination.kind === 'page'
                          ? `Page (max ${provider.capabilities.pagination.maxPage})`
                          : provider.capabilities.pagination.kind}
                      </span>
                    </div>
                    <div className="pt-1 flex items-center justify-between border-t border-border/30">
                      <span>Documentation:</span>
                      <a
                        href={provider.identity.docsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        Upstream docs <ExternalLink className="size-2.5" />
                      </a>
                    </div>
                    {provider.identity.licenseNote && (
                      <p className="italic pt-1 text-muted-foreground">{provider.identity.licenseNote}</p>
                    )}
                  </div>
                </details>

                <p className="text-[10px] text-muted-foreground italic">
                  {provider.usage.accountingNote}
                </p>
              </div>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}
