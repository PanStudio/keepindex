import { describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLUGIN_SERVER_SOURCES, pluginServerSourceDigest } from '../scripts/build-plugin-server'

const root = join(import.meta.dir, '..')
const plugin = join(root, 'pancode')

describe('KeepIndex Agent Plugin', () => {
  it('ships a server.mjs built from the current MCP sources', () => {
    const banner = readFileSync(join(plugin, 'server.mjs'), 'utf8').split('\n', 2)[1] ?? ''
    expect(banner).toBe(`// source-sha256: ${pluginServerSourceDigest(root)}`)
  })

  it('digests every module the bundle contains', () => {
    const bundled = [...readFileSync(join(plugin, 'server.mjs'), 'utf8').matchAll(/^\/\/ ([a-z][\w./-]*\.ts)$/gm)].map((match) => match[1])
    expect(bundled.length).toBeGreaterThan(0)
    for (const path of bundled) expect(PLUGIN_SERVER_SOURCES).toContain(path)
  })

  it('defaults to the loopback URL that the docs and the trust command name', () => {
    const entry = readFileSync(join(root, 'cli/mcp-entry.ts'), 'utf8')
    expect(entry).toContain("PLUGIN_DEFAULT_KEEPINDEX_URL = 'http://127.0.0.1:5173'")
    expect(readFileSync(join(plugin, 'README.md'), 'utf8')).toContain('default `http://127.0.0.1:5173`')
    expect(readFileSync(join(plugin, 'README.md'), 'utf8')).toContain('pancode mcp trust keepindex --allow 127.0.0.1:5173')
    expect(readFileSync(join(plugin, 'skills/keepindex-grounded-search/SKILL.md'), 'utf8')).toContain('pancode mcp trust keepindex --allow 127.0.0.1:5173')
  })

  it('tells operators how to reach KeepIndex on a non-default port', () => {
    const readme = readFileSync(join(plugin, 'README.md'), 'utf8')
    expect(readme).toContain('export KEEPINDEX_URL=http://127.0.0.1:5273')
    expect(readme).toContain('pancode mcp trust keepindex --allow 127.0.0.1:5273')
    expect(readFileSync(join(plugin, 'skills/keepindex-grounded-search/SKILL.md'), 'utf8')).toContain('`KEEPINDEX_URL`')
  })

  it('declares every component it names and classifies every tool as read', async () => {
    const manifest = JSON.parse(readFileSync(join(plugin, 'plugin.json'), 'utf8'))
    expect(manifest.$schema).toBe('https://agent-plugins.org/schemas/1.0.0/plugin.schema.json')
    for (const component of manifest.extensions['dev.pancode'].components) expect(existsSync(join(plugin, component.path))).toBe(true)
    const { createMcpServer } = await import('../cli/mcp-server')
    const toolNames = createMcpServer({ appUrl: 'http://127.0.0.1:5173', version: 'test' }).tools.map((tool) => tool.name).sort()
    const classes = JSON.parse(readFileSync(join(plugin, 'mcp.json'), 'utf8')).mcpServers.keepindex.toolActionClasses
    expect(Object.keys(classes).sort()).toEqual(toolNames)
    expect(Object.values(classes).every((value) => value === 'read')).toBe(true)
  })

  it('offers the plugin to Claude Code and Codex from the repository', () => {
    const read = (path: string) => JSON.parse(readFileSync(join(root, path), 'utf8'))
    expect(existsSync(join(root, read('.claude-plugin/marketplace.json').plugins[0].source, '.mcp.json'))).toBe(true)
    expect(read('.agents/plugins/marketplace.json').plugins[0].source.path).toBe('./')
    const codex = read('.codex-plugin/plugin.json')
    expect(codex.version).toBe(read('pancode/plugin.json').version)
    expect(existsSync(join(root, codex.skills))).toBe(true)
    expect(existsSync(join(root, read(codex.mcpServers).mcpServers.keepindex.args[0]))).toBe(true)
  })

  it('runs under Node and lists the tools over stdio', async () => {
    const child = Bun.spawn(['node', join(plugin, 'server.mjs')], {
      stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
      env: { PATH: process.env.PATH ?? '', KEEPINDEX_URL: 'http://127.0.0.1:5173' },
    })
    child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n')
    child.stdin.end()
    const output = await new Response(child.stdout).text()
    expect(await child.exited).toBe(0)
    const messages = output.trim().split('\n').map((line) => JSON.parse(line))
    expect(messages.find((message) => message.id === 1)?.result.serverInfo.name).toBe('keepindex')
    expect(messages.find((message) => message.id === 2)?.result.tools).toHaveLength(4)
  })

  it('refuses a KeepIndex URL that is not loopback', async () => {
    const child = Bun.spawn(['node', join(plugin, 'server.mjs')], {
      stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
      env: { PATH: process.env.PATH ?? '', KEEPINDEX_URL: 'http://example.com:5173' },
    })
    child.stdin.end()
    expect(await child.exited).toBe(2)
    expect(await new Response(child.stderr).text()).toContain('loopback')
  })
})
