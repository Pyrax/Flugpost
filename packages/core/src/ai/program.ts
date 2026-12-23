import { type System, UserError } from '../context.ts'
import { type Answer, estimate, type Question, readJson, type ToolCall } from './ask.ts'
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

/**
 * AI programs that are already installed and signed in, such as Claude Code. Each one gets the text on its input and
 * runs with its tools for files, commands and the web switched off, so an article cannot make it do anything here.
 */
const programs: Record<
  string,
  {
    /** The versions whose limits are known to work. */
    version?: RegExp
    args(model: string, system: string): string[]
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
      const result = readJson(output) as
        | {
            result?: string
            is_error?: boolean
            usage?: { input_tokens?: number; output_tokens?: number }
          }
        | undefined
      if (result?.is_error)
        throw new UserError(
          `Claude Code reported a problem: ${result.result?.slice(0, 200) ?? 'unknown'}`,
        )
      return {
        text: result?.result ?? output,
        usage: result?.usage && {
          input: result.usage.input_tokens ?? 0,
          output: result.usage.output_tokens ?? 0,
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
      '--no-subagents',
      '--web-search',
      'disabled',
      ...codexTools.flatMap((tool) => ['--disable', tool]),
      ...(model ? ['--model', model] : []),
      '-',
    ],
    read: (output) => ({ text: output.trim() }),
  },
  opencode: {
    version: /^1\./,
    args: (model) => ['run', '--pure', '--format', 'json', ...(model ? ['--model', model] : [])],
    read(output) {
      const text = output
        .split('\n')
        .flatMap((line) => {
          const event = readJson(line) as { type?: string; part?: { text?: string } } | undefined
          return event?.type === 'text' && event.part?.text ? [event.part.text] : []
        })
        .join('')
      return { text: text || output.trim() }
    },
  },
}

export async function askProgram(
  system: System,
  { provider, model }: Model,
  question: Question,
): Promise<Answer> {
  const program = programs[provider.id]
  if (!program || !provider.program || !system.host.runProgram)
    throw new UserError(`${provider.name} does not work on this device.`)
  if (program.version) {
    const version = (await system.host.runProgram(provider.program, ['--version'], '')).trim()
    if (!program.version.test(version))
      throw new UserError(`Flugpost does not know ${provider.name} ${version} yet.`)
  }
  const instructions = question.tools?.length
    ? `${question.system}\n\n${toolText(question.tools)}`
    : question.system
  const separate = provider.id === 'claude-code'
  const transcript = question.messages.map(toText).join('\n\n')
  const input = separate ? transcript : `${instructions}\n\n---\n\n${transcript}`
  const output = await system.host.runProgram(
    provider.program,
    program.args(model, instructions),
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
