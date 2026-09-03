import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import { loadModelEnv } from '@dms/config';
import { createLogger } from '@dms/observability';
import {
  FakeModelProvider,
  ModelGateway,
  ModelProviderError,
  OllamaProvider,
  buildDiagnosticRequest,
  diagnosticResponseSchema,
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../../.env') });

/** Makes one small structured generation request through the real gateway/provider stack. */
async function main(): Promise<void> {
  const env = loadModelEnv();
  const logger = createLogger({ serviceName: 'model-smoke', level: env.LOG_LEVEL });

  const gateway = new ModelGateway({
    providers: [
      new OllamaProvider({
        baseUrl: env.OLLAMA_BASE_URL,
        model: env.OLLAMA_MODEL,
        timeoutMs: env.MODEL_TIMEOUT_MS,
      }),
      new FakeModelProvider(),
    ],
    defaultProviderId: env.MODEL_PROVIDER,
    logger,
  });

  console.log(
    `Running one small structured generation via "${env.MODEL_PROVIDER}" (model: ${env.OLLAMA_MODEL})...`,
  );

  const request = buildDiagnosticRequest(env.OLLAMA_MODEL, env.MODEL_PROVIDER);
  const start = Date.now();

  try {
    const result = await gateway.generate(request, {
      responseSchema: diagnosticResponseSchema,
      correlation: { operation: 'model-smoke' },
    });

    console.log(`\nmodel:smoke passed in ${Date.now() - start}ms`);
    console.log(`  result: ${JSON.stringify(result.structuredOutput)}`);
    console.log(`  usage:  ${JSON.stringify(result.usage)}`);
    console.log(`  finishReason: ${result.finishReason}`);
  } catch (error) {
    console.error(`\nmodel:smoke FAILED after ${Date.now() - start}ms`);
    if (error instanceof ModelProviderError) {
      console.error(`  code: ${error.code}`);
      console.error(`  message: ${error.message}`);
    } else if (error instanceof Error) {
      console.error(`  ${error.message}`);
    }
    process.exitCode = 1;
  }
}

void main();
