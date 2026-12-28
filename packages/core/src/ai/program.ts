import { type System, UserError } from '../context.ts'
import {
  type Answer,
  estimate,
  type Question,
  readJson,
  reported,
  type ToolCall,
} from './answer.ts'
import type { Model } from './connections.ts'

/** What these programs could otherwise reach on this computer. */
const codexTools = [
  'shell_tool',
  'unified_exec',
  'view_image',
  'apps',
  'plugins',
  'browser_use',
  'computer_use',
  'image_generation',
]

interface ClaudeResult {
  result?: string
  errors?: string[]
  is_error?: boolean
  usage?: {
    input_tokens?: number
    cache_creation_input_tokens?: number
    cache_read_input_tokens?: number
    output_tokens?: number
  }
}

/** Version 1 puts the message of an error into "data", version 2 does not. */
interface OpenCodeEvent {
  type?: string
  part?: { text?: string }
  error?: { message?: string; data?: { message?: string } }
}

/**
 * AI programs that are already installed and signed in, such as Claude Code. Each one gets the text on its input and
 * runs with its tools for files, commands and the web switched off, so an article cannot make it do anything here.
 */
const programs: Record<
  string,
  {
    /** The versions whose limits are known to work. */
    version?: RegExp
    args(model: string, system: string, version: string): string[]
    read(output: string): Partial<Answer> & { text: string }
  }
> = {
  'claude-code': {
    args: (model, system) => [
      '-p',
      '--output-format',
      'json',
      '--tools',
      '',
      '--strict-mcp-config',
      '--setting-sources',
      '',
      '--no-session-persistence',
      '--system-prompt',
      system,
      ...(model ? ['--model', model] : []),
    ],
    read(output) {
      const answer = readJson(output)
      // With "Verbose output" switched on, it lists every message, and the result is one of them.
      const result = (
        Array.isArray(answer) ? answer.find((entry) => entry?.type === 'result') : answer
      ) as ClaudeResult | undefined
      if (result?.is_error) throw reported('Claude Code', result.result || result.errors?.[0])
      const usage = result?.usage
      return {
        text: result?.result ?? output,
        usage: usage && {
          input:
            (usage.input_tokens ?? 0) +
            (usage.cache_creation_input_tokens ?? 0) +
            (usage.cache_read_input_tokens ?? 0),
          output: usage.output_tokens ?? 0,
        },
      }
    },
  },
  codex: {
    args: (model) => [
      'exec',
      '--sandbox',
      'read-only',
      '--skip-git-repo-check',
      '--ephemeral',
      '--ignore-user-config',
      // The options of their own for these two only exist since 0.179 and 0.180.
      '--config=agents.enabled=false',
      '--config=web_search=disabled',
      ...codexTools.flatMap((tool) => ['--disable', tool]),
      ...(model ? ['--model', model] : []),
      '-',
    ],
    read: (output) => ({ text: output.trim() }),
  },
  opencode: {
    version: /^[12]\./,
    args: (model, _, version) => [
      'run',
      // Version 2 otherwise answers from a service in the background that does not get our limits.
      ...(version.startsWith('1.') ? ['--pure'] : ['--standalone', '--archived']),
      '--agent',
      'flugpost',
      // Without a title, OpenCode sends the whole text to a model a second time to get one.
      '--title',
      'Flugpost',
      '--format',
      'json',
      ...(model ? ['--model', model] : []),
    ],
    read(output) {
      const events = output.split('\n').map((line) => (readJson(line) ?? {}) as OpenCodeEvent)
      const problem = events.find(({ type }) => type === 'error')?.error
      if (problem) throw reported('OpenCode', problem.data?.message ?? problem.message)
      return {
        text: events.map(({ type, part }) => (type === 'text' && part?.text) || '').join(''),
      }
    },
  },
}

/** Linux starts no program with a longer argument than 131,072 bytes. The rest is for the end that it adds. */
const mostInArgument = 130_000

export async function askProgram(
  system: System,
  { provider, model }: Model,
  question: Question,
): Promise<Answer> {
  const program = programs[provider.id]
  if (!program || !provider.program || !system.host.runProgram)
    throw new UserError(`${provider.name} does not work on this device.`)
  // Version 2 of OpenCode says "opencode v2.6.7", version 1 only the number.
  const version = program.version
    ? (await system.host.runProgram(provider.program, ['--version'], '')).replace(/^\D+/, '').trim()
    : ''
  if (program.version && !program.version.test(version))
    throw new UserError(`Flugpost does not know ${provider.name} ${version} yet.`)
  const instructions = question.tools?.length
    ? `${question.system}\n\n${toolText(question.tools)}`
    : question.system
  const separate =
    provider.id === 'claude-code' &&
    !system.host.hasShortArguments &&
    new TextEncoder().encode(instructions).length < mostInArgument
  const transcript = question.messages.map(toText).join('\n\n')
  const input = separate ? transcript : `${instructions}\n\n---\n\n${transcript}`
  const output = await system.host.runProgram(
    provider.program,
    program.args(
      model,
      separate ? instructions : 'Follow the instructions at the beginning of the message.',
      version,
    ),
    input,
  )
  const { text, usage } = program.read(output)
  const calls = question.tools?.length ? readCalls(text) : []
  const visible = text.replace(callPattern, '').trim()
  if (visible) question.onText?.(visible)
  return { text: visible, calls, usage: usage ?? estimate(question, text) }
}

/** These programs have their own tools, so ours are described in the text and called with one line of JSON. */
const callPattern = /^CALL (\{.*\})\s*$/gm

const toolText = (tools: NonNullable<Question['tools']>) =>
  `To use a tool, answer with nothing but lines of this form, one for each call, and wait for the result:
CALL {"name": "tool name", "input": {}}

Tools:
${tools.map(({ name, description, schema }) => `${name}: ${description}\nInput: ${JSON.stringify(schema)}`).join('\n\n')}`

export function readCalls(text: string): ToolCall[] {
  return [...text.matchAll(callPattern)].flatMap(([, json], index) => {
    const call = readJson(json ?? '') as { name?: string; input?: unknown } | undefined
    return call?.name ? [{ id: `call-${index}`, name: call.name, input: call.input ?? {} }] : []
  })
}

function toText(message: Question['messages'][number]): string {
  if (message.role === 'tool') return `Result of ${message.name}:\n${message.text}`
  const calls =
    message.role === 'assistant'
      ? (message.calls ?? []).map(({ name, input }) => `CALL ${JSON.stringify({ name, input })}`)
      : []
  return [`${message.role === 'user' ? 'Person' : 'You'}: ${message.text}`, ...calls].join('\n')
}
