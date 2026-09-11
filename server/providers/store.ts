/**
 * Provider configuration precedence:
 * packaged SearXNG defaults (read-only mount, restart required)
 *   < environment variables
 *   < search-providers.json user overrides
 *   < per-request options
 */

import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import {
  readKeepIndexEnvironment,
  type Environment,
} from '../environment'
import type { ProviderConfig, UsageEstimate } from './contract'
import { requireLocalSearchEndpoint } from '../local-service-policy'

export type ProviderUsageSnapshot = {
  day: string
  dayRequests: number
  dayUnits: number
  dayCostUsd: number
  month: string
  monthRequests: number
  monthUnits: number
  monthCostUsd: number
}

export type ProviderStoreData = {
  version: 1
  revision: number
  providers: Record<string, ProviderConfig>
  usage: Record<string, ProviderUsageSnapshot>
}

export type ProviderConfigPatch = {
  enabled?: boolean
  priority?: number
  settings?: Record<string, string | number | boolean>
  secrets?: Record<string, string | undefined>
  budgets?: {
    requestsPerDay?: number | null
    monthlySpendUsd?: number | null
  }
}

export function searchProvidersPath(environment: Environment = process.env): string {
  const custom = readKeepIndexEnvironment('SEARCH_PROVIDERS_PATH', environment)
  if (custom) return resolve(custom)
  const dbPath = readKeepIndexEnvironment('DB_PATH', environment) || 'server/keepindex.sqlite'
  return resolve(dirname(dbPath), 'search-providers.json')
}

export function createEmptyProviderStore(): ProviderStoreData {
  return {
    version: 1,
    revision: 1,
    providers: {},
    usage: {},
  }
}

export function loadProviderStore(filePath?: string): ProviderStoreData {
  const targetPath = filePath ?? searchProvidersPath()
  if (!existsSync(targetPath)) {
    return createEmptyProviderStore()
  }

  try {
    const raw = readFileSync(targetPath, 'utf8')
    const parsed = JSON.parse(raw) as Partial<ProviderStoreData>
    if (parsed.version !== 1 || typeof parsed.providers !== 'object' || parsed.providers === null) {
      return createEmptyProviderStore()
    }
    return {
      version: 1,
      revision: typeof parsed.revision === 'number' ? parsed.revision : 1,
      providers: parsed.providers as Record<string, ProviderConfig>,
      usage: (parsed.usage && typeof parsed.usage === 'object' ? parsed.usage : {}) as Record<string, ProviderUsageSnapshot>,
    }
  } catch {
    return createEmptyProviderStore()
  }
}

export function saveProviderStore(store: ProviderStoreData, filePath?: string): void {
  const targetPath = filePath ?? searchProvidersPath()
  const parentDir = dirname(targetPath)
  mkdirSync(parentDir, { recursive: true, mode: 0o700 })
  // mkdir's mode does not tighten permissions on an existing directory.
  chmodSync(parentDir, 0o700)

  const temporary = `${targetPath}.${randomUUID()}.tmp`
  const serialized = JSON.stringify(store, null, 2) + '\n'
  writeFileSync(temporary, serialized, { mode: 0o600 })
  renameSync(temporary, targetPath)
}

export function updateProviderConfig(
  id: string,
  patch: ProviderConfigPatch,
  filePath?: string,
  baseStore?: ProviderStoreData
): ProviderStoreData {
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
  const unsafeName = (key: string) => ['__proto__', 'prototype', 'constructor'].includes(key)
  if (unsafeName(id) || !isRecord(patch)) throw new Error('Invalid provider configuration')
  if (patch.secrets !== undefined) {
    if (!isRecord(patch.secrets)) throw new Error('Invalid provider secrets')
    for (const [key, value] of Object.entries(patch.secrets)) {
      if (unsafeName(key) || key.length > 100 || (value !== undefined && (typeof value !== 'string' || value.length > 16_384))) {
        throw new Error('Invalid provider secret field')
      }
    }
  }
  if (patch.settings !== undefined) {
    if (!isRecord(patch.settings)) throw new Error('Invalid provider settings')
    for (const [key, value] of Object.entries(patch.settings)) {
      if (unsafeName(key) || /key|token|secret|authorization/i.test(key) || key.length > 100
        || !['string', 'number', 'boolean'].includes(typeof value)
        || (typeof value === 'string' && value.length > 4000)) {
        throw new Error('Invalid provider setting; credentials belong in secrets')
      }
    }
    if (id === 'searxng' && patch.settings.url !== undefined) {
      if (typeof patch.settings.url !== 'string') throw new Error('Invalid SearXNG URL')
      patch = { ...patch, settings: { ...patch.settings, url: requireLocalSearchEndpoint(patch.settings.url) } }
    }
  }
  const store = baseStore ?? loadProviderStore(filePath)
  const existing = store.providers[id] ?? {
    enabled: true,
    priority: 10,
    settings: {},
    secrets: {},
    budgets: { requestsPerDay: null, monthlySpendUsd: null },
  }

  const secrets: Record<string, string> = { ...existing.secrets }
  if (patch.secrets) {
    for (const [key, value] of Object.entries(patch.secrets)) {
      if (value === '') {
        delete secrets[key]
      } else if (value !== undefined) {
        secrets[key] = value
      }
    }
  }

  const updatedConfig: ProviderConfig = {
    enabled: patch.enabled !== undefined ? patch.enabled : existing.enabled,
    priority: patch.priority !== undefined ? patch.priority : existing.priority,
    settings: patch.settings ? { ...existing.settings, ...patch.settings } : { ...existing.settings },
    secrets,
    budgets: {
      requestsPerDay: patch.budgets?.requestsPerDay !== undefined
        ? patch.budgets.requestsPerDay
        : existing.budgets.requestsPerDay,
      monthlySpendUsd: patch.budgets?.monthlySpendUsd !== undefined
        ? patch.budgets.monthlySpendUsd
        : existing.budgets.monthlySpendUsd,
    },
  }

  store.providers[id] = updatedConfig
  store.revision = (store.revision || 1) + 1
  saveProviderStore(store, filePath)
  return store
}

export function recordProviderUsage(
  store: ProviderStoreData,
  providerId: string,
  estimate: UsageEstimate,
  nowTimestamp: number = Date.now()
): void {
  const date = new Date(nowTimestamp)
  const currentDay = date.toISOString().slice(0, 10)
  const currentMonth = date.toISOString().slice(0, 7)

  const existing = store.usage[providerId] ?? {
    day: currentDay,
    dayRequests: 0,
    dayUnits: 0,
    dayCostUsd: 0,
    month: currentMonth,
    monthRequests: 0,
    monthUnits: 0,
    monthCostUsd: 0,
  }

  const dayMatches = existing.day === currentDay
  const monthMatches = existing.month === currentMonth

  const requestsToAdd = estimate.requests || 1
  const unitsToAdd = estimate.units ?? 0
  const costToAdd = estimate.estimatedCost?.amount ?? 0

  store.usage[providerId] = {
    day: currentDay,
    dayRequests: (dayMatches ? existing.dayRequests : 0) + requestsToAdd,
    dayUnits: (dayMatches ? existing.dayUnits : 0) + unitsToAdd,
    dayCostUsd: Number(((dayMatches ? existing.dayCostUsd : 0) + costToAdd).toFixed(6)),
    month: currentMonth,
    monthRequests: (monthMatches ? existing.monthRequests : 0) + requestsToAdd,
    monthUnits: (monthMatches ? existing.monthUnits : 0) + unitsToAdd,
    monthCostUsd: Number(((monthMatches ? existing.monthCostUsd : 0) + costToAdd).toFixed(6)),
  }
}
