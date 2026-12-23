/** The services and programs Flugpost can use. Any other service with an OpenAI-compatible API works as "custom". */
export interface Provider {
  id: string
  name: string
  kind: 'openai' | 'anthropic' | 'program'
  baseUrl?: string
  /** Where a person gets a key. */
  keyUrl?: string
  /** What people should know before they send articles there. */
  privacy: 'local' | 'account' | 'cloud' | 'training'
  hint: string
  /** Programs only: the command that must be installed. */
  program?: string
  /** First match in the service's model list is suggested. */
  prefer: { texts: RegExp[]; chat: RegExp[] }
  /** Decision models answer yes or no for a fraction of the price of a text model. */
  decisions?: { style: 'questions' | 'openai' | 'cloudflare'; models: string[] }
}

export const providers: Provider[] = [
  {
    id: 'openrouter',
    name: 'OpenRouter',
    kind: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/settings/keys',
    privacy: 'training',
    hint: 'One key for hundreds of models, some of them free. Free models may learn from what you send.',
    prefer: { texts: [/^openrouter\/free$/], chat: [/^openrouter\/free$/] },
    decisions: {
      style: 'questions',
      models: ['~typesafe/jev-latest', 'cloudflare/clef-flash', 'typesafe/jev-1.14'],
    },
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    kind: 'program',
    program: 'claude',
    privacy: 'account',
    hint: 'Uses the Claude Code you already signed in to on this computer.',
    prefer: { texts: [/^haiku$/], chat: [/^sonnet$/] },
  },
  {
    id: 'codex',
    name: 'Codex',
    kind: 'program',
    program: 'codex',
    privacy: 'account',
    hint: 'Uses the Codex you already signed in to on this computer.',
    prefer: { texts: [/^$/], chat: [/^$/] },
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    kind: 'program',
    program: 'opencode',
    privacy: 'training',
    hint: 'Uses the OpenCode on this computer, which includes free models. Some of them may learn from what you send.',
    prefer: { texts: [/^$/], chat: [/^$/] },
  },
  {
    id: 'ollama',
    name: 'Ollama',
    kind: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    privacy: 'local',
    hint: 'Free models on your own computer. Nothing leaves it.',
    prefer: { texts: [/./], chat: [/./] },
  },
  {
    id: 'lm-studio',
    name: 'LM Studio',
    kind: 'openai',
    baseUrl: 'http://localhost:1234/v1',
    privacy: 'local',
    hint: 'Free models on your own computer. Nothing leaves it.',
    prefer: { texts: [/^(?!.*embed)/], chat: [/^(?!.*embed)/] },
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    keyUrl: 'https://platform.claude.com/settings/keys',
    privacy: 'cloud',
    hint: 'Claude through a paid API key.',
    prefer: {
      texts: [/^claude-haiku-5-5/, /^claude-haiku/],
      chat: [/^claude-opus-5-6/, /^claude-opus/, /^claude-sonnet/],
    },
  },
  {
    id: 'openai',
    name: 'OpenAI',
    kind: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    keyUrl: 'https://platform.openai.com/api-keys',
    privacy: 'cloud',
    hint: 'GPT through a paid API key.',
    prefer: { texts: [/^gpt-6-luna$/, /luna|mini|nano/], chat: [/^gpt-6-luna$/, /^gpt-6/, /^gpt/] },
    decisions: { style: 'openai', models: ['gpt-6-luna'] },
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    kind: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyUrl: 'https://aistudio.google.com/apikey',
    privacy: 'training',
    hint: 'Has a free tier. On the free tier Google may learn from what you send.',
    prefer: {
      texts: [/gemini-flash-lite-latest$/, /flash-lite/, /flash/],
      chat: [/gemini-flash-latest$/, /flash(?!-lite)/, /gemini/],
    },
  },
  {
    id: 'mistral',
    name: 'Mistral',
    kind: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    keyUrl: 'https://console.mistral.ai/api-keys',
    privacy: 'cloud',
    hint: 'A European provider.',
    prefer: {
      texts: [/^mistral-small-latest$/, /small/],
      chat: [/^mistral-medium-latest$/, /^mistral-large-latest$/, /mistral/],
    },
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare Workers AI',
    kind: 'openai',
    baseUrl: 'https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1',
    keyUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    privacy: 'cloud',
    hint: 'Open models with a free daily allowance. Put your account ID into the address.',
    prefer: { texts: [/./], chat: [/./] },
    decisions: { style: 'cloudflare', models: ['clef-flash', 'clef'] },
  },
  {
    id: 'custom',
    name: 'Another service',
    kind: 'openai',
    privacy: 'cloud',
    hint: 'Any service or router with an OpenAI-compatible API.',
    prefer: { texts: [/./], chat: [/./] },
  },
]

export const providerOf = (id: string) => providers.find((provider) => provider.id === id)
