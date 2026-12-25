/** The services and programs Flugpost can use. Any other service with an OpenAI-compatible API works as "custom". */
export interface Provider {
  id: string
  name: string
  /** "device" is the AI that a phone brings along, see device.ts. */
  kind: 'openai' | 'ollama' | 'anthropic' | 'program' | 'device'
  /** With ACCOUNT_ID in it when every account has an address of its own. */
  baseUrl?: string
  /** Where a person gets a key. */
  keyUrl?: string
  /** What to do there, when making a key is not all. */
  keySteps?: string
  /** Where a person gets the program that answers on their own computer. */
  downloadUrl?: string
  /** An address that only answers to a valid key, when the list of models is public. */
  checkUrl?: string
  /** What people should know before they send articles there. */
  privacy: 'device' | 'local' | 'account' | 'cloud' | 'training'
  hint: string
  /** Programs only: the command that must be installed. */
  program?: string
  /** First match in the service's model list is suggested. The assistant gets the same one unless it has its own list. */
  prefer: { texts: RegExp[]; chat?: RegExp[] }
  /** Decision models answer yes or no for a fraction of the price of a text model. */
  decisions?: { style: 'questions' | 'openai' | 'cloudflare'; models: string[] }
}

export const providers: Provider[] = [
  {
    id: 'gemini-nano',
    name: 'Gemini Nano',
    kind: 'device',
    privacy: 'device',
    hint: 'The AI that Android brings along on some phones. It is free and works without a connection.',
    prefer: { texts: [], chat: [] },
  },
  {
    id: 'apple-intelligence',
    name: 'Apple Intelligence',
    kind: 'device',
    privacy: 'device',
    hint: 'The AI that newer iPhones bring along. It is free and works without a connection.',
    prefer: { texts: [], chat: [] },
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    kind: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/settings/keys',
    checkUrl: 'https://openrouter.ai/api/v1/key',
    privacy: 'training',
    hint: 'A good start: free to use, and one key opens hundreds of AI models. The free ones may learn from what you send.',
    // The second one takes a random free model, and many of those spend the whole answer on thinking.
    prefer: { texts: [/^nvidia\/nemotron-3-ultra-.*:free$/, /^openrouter\/free$/] },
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
    hint: 'Uses the Claude Code you already signed in to on this computer. Keys in its settings file are not used.',
    prefer: { texts: [/^haiku$/], chat: [/^sonnet$/] },
  },
  {
    id: 'codex',
    name: 'Codex',
    kind: 'program',
    program: 'codex',
    privacy: 'account',
    hint: 'Uses the Codex you already signed in to on this computer.',
    prefer: { texts: [/^$/] },
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    kind: 'program',
    program: 'opencode',
    privacy: 'training',
    hint: 'Uses the OpenCode on this computer, which includes free models. Some of them may learn from what you send.',
    prefer: { texts: [/^$/] },
  },
  {
    id: 'ollama',
    name: 'Ollama',
    kind: 'ollama',
    baseUrl: 'http://localhost:11434/v1',
    downloadUrl: 'https://ollama.com/download',
    privacy: 'local',
    hint: 'Free models on your own computer. Nothing leaves it.',
    prefer: { texts: [/./] },
  },
  {
    id: 'lm-studio',
    name: 'LM Studio',
    kind: 'openai',
    baseUrl: 'http://localhost:1234/v1',
    downloadUrl: 'https://lmstudio.ai/download',
    privacy: 'local',
    hint: 'Free models on your own computer. Nothing leaves it.',
    prefer: { texts: [/^(?!.*embed)/] },
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    keyUrl: 'https://platform.claude.com/keys/api-keys',
    keySteps:
      'Choose “Create key”. Under “Scope”, pick one workspace, not the whole organization. Copy the key here.',
    privacy: 'cloud',
    hint: 'Claude. You pay for what you use, also with a subscription to Claude.',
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
    hint: 'The AI behind ChatGPT. You pay for what you use, also with a subscription to ChatGPT.',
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
    hint: 'Has a free plan. On the free plan Google may learn from what you send.',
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
    privacy: 'training',
    hint: 'A European provider with a free plan. On the free plan Mistral may learn from what you send.',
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
    keyUrl: 'https://dash.cloudflare.com/?to=/:account/ai/workers-ai',
    keySteps:
      'Choose “Use REST API” on the page of Workers AI. It makes the key, which is called API token there, and shows your account ID.',
    privacy: 'cloud',
    hint: 'Open models with a free daily allowance.',
    // The first ones are cheap enough for the allowance. Some of the others need a paid plan.
    prefer: { texts: [/\/gemma-4-/, /\/mistral-small-/, /\/llama-3\.3-/] },
    decisions: { style: 'cloudflare', models: ['clef-flash', 'clef'] },
  },
  {
    id: 'custom',
    name: 'Another service',
    kind: 'openai',
    privacy: 'cloud',
    hint: 'Any service or router with an OpenAI-compatible API.',
    prefer: { texts: [/./] },
  },
]

export const providerOf = (id: string) => providers.find((provider) => provider.id === id)
