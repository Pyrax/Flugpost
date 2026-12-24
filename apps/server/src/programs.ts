import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { type Host, programLimits, UserError } from '@flugpost/core'

/** The program of Claude Code is called claude. Both names work in the settings. */
const programName = (name: string) => name.replace(/^claude-code$/, 'claude')

export const isInstalled = (name: string): boolean =>
  (process.env.PATH ?? '')
    .split(delimiter)
    .some((folder) => existsSync(join(folder, programName(name))))

/** Runs an AI program of the administrator in an empty folder, without the secrets of this server. */
export function programs(names: string[]): NonNullable<Host['runProgram']> {
  const allowed = names.map(programName)
  return async (program, args, input) => {
    if (!allowed.includes(program)) throw new UserError(`This server does not run ${program}.`)
    const folder = await mkdtemp(join(tmpdir(), 'flugpost-'))
    try {
      return await run(program, args, input, folder)
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  }
}

function run(program: string, args: string[], input: string, cwd: string): Promise<string> {
  const { SMTP_URL: _, GOOGLE_CLIENT_SECRET: __, FLUGPOST_SETUP_CODE: ___, ...env } = process.env
  return new Promise((done, fail) => {
    const child = execFile(
      program,
      args,
      { cwd, env: { ...env, ...programLimits }, timeout: 300_000, maxBuffer: 20_000_000 },
      (error, stdout, stderr) => {
        // Claude Code and OpenCode say in their answer what went wrong.
        if (!error || /"is_error":true|"type":"error"/.test(stdout)) done(stdout)
        else if (error.code === 'ENOENT')
          fail(new UserError(`${program} is not installed on this server.`))
        else fail(new UserError(reasonIn(stderr) || `${program} failed.`))
      },
    )
    // A program that stops early does not read its input. The callback above tells why it stopped.
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
  })
}

/** Codex writes its settings and the whole question there first. What went wrong is the last line of this kind. */
const reasonIn = (output: string) =>
  (output.match(/^error: .*$/gim)?.at(-1) ?? output.trim()).slice(0, 300)
