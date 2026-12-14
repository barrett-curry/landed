'use strict'

// Real environment variables win over .env.
try {
  const preset = { ...process.env }
  process.loadEnvFile('.env')
  Object.assign(process.env, preset)
} catch { /* .env is optional */ }
