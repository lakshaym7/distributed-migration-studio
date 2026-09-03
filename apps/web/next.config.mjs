import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import { loadWebEnv } from '@dms/config';

// This app shares a single .env file at the repo root (see .env.example)
// rather than duplicating one under apps/web, which is the one place Next
// would look automatically. Loading it explicitly here — before Next reads
// process.env for its NEXT_PUBLIC_* inlining — keeps that single source of
// truth working. This also validates configuration at startup: an invalid
// or missing NEXT_PUBLIC_API_URL fails the dev/build command immediately
// with a readable error instead of a broken client-side fetch later.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../.env') });
loadWebEnv(process.env);

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
};

export default nextConfig;
