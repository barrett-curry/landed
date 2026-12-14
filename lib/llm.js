'use strict'

// Builds the chat model for a provider. anthropic is Claude, cluster is any OpenAI compatible endpoint.
function makeModel(provider = process.env.LLM_PROVIDER || 'anthropic', options = {}) {
  if (provider === 'anthropic') {
    const { ChatAnthropic } = require('@langchain/anthropic')
    // Current Claude models reject a temperature setting, so none is sent.
    return new ChatAnthropic({
      model: process.env.LLM_MODEL || 'claude-haiku-5-5',
      apiKey: process.env.ANTHROPIC_API_KEY,
      ...options
    })
  }

  if (provider === 'cluster') {
    const { ChatOpenAI } = require('@langchain/openai')
    return new ChatOpenAI({
      model: process.env.CLUSTER_LLM_MODEL,
      apiKey: process.env.CLUSTER_API_KEY,
      configuration: { baseURL: process.env.CLUSTER_BASE_URL },
      temperature: 0,
      ...options
    })
  }

  throw new Error(`Unknown LLM provider "${provider}". Use anthropic or cluster.`)
}

// A reply's text, whether the model returned a string or a list of content blocks.
// Reasoning models sometimes leave their thinking inline, which is not part of the answer.
function textOf(response) {
  const content = response.content
  const text = typeof content === 'string'
    ? content
    : content.filter((block) => block.type === 'text').map((block) => block.text).join('')
  return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
}

module.exports = { makeModel, textOf }
