import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import { loadModelEnv } from '@dms/config';
import { OllamaProvider } from '../src/index.js';

// Same repo-root .env convention as apps/api and apps/worker.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../../.env') });

/**
 * Verifies Ollama is reachable and the configured model is installed.
 * Generates no text — this is a connectivity/config check only.
 */
async function main(): Promise<void> {
  const env = loadModelEnv();

  if (env.MODEL_PROVIDER !== 'ollama') {
    console.log(`MODEL_PROVIDER is "${env.MODEL_PROVIDER}", not "ollama" — nothing to check.`);
    return;
  }

  console.log(`Checking Ollama at ${env.OLLAMA_BASE_URL} for model "${env.OLLAMA_MODEL}"...`);

  const provider = new OllamaProvider({
    baseUrl: env.OLLAMA_BASE_URL,
    model: env.OLLAMA_MODEL,
    timeoutMs: env.MODEL_TIMEOUT_MS,
  });

  const availability = await provider.checkAvailability();

  console.log(`  reachable:       ${availability.reachable}`);
  console.log(`  modelInstalled:  ${availability.modelInstalled ?? 'unknown'}`);
  console.log(`  latencyMs:       ${availability.latencyMs ?? 'n/a'}`);
  if (availability.message) {
    console.log(`  message:         ${availability.message}`);
  }

  if (!availability.available) {
    console.error(
      '\nmodel:check FAILED — Ollama is not reachable, or the configured model is not installed.',
    );
    if (availability.reachable && availability.modelInstalled === false) {
      console.error(`Run: ollama pull ${env.OLLAMA_MODEL}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log('\nmodel:check passed.');
}

void main();
