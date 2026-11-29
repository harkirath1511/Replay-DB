import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ['postgres', '@electric-sql/pglite'],
  webpack(config, { isServer }) {
    if (!isServer) {
      // Emit the PostgreSQL WASM and filesystem bundle for the browser worker.
      config.module.rules.push({ test: /\.(wasm|data)$/, type: 'asset/resource' });
    }
    return config;
  },
  outputFileTracingRoot: __dirname,
};

export default nextConfig;
