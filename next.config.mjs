import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ['postgres', '@electric-sql/pglite'],
  webpack(config, { isServer, webpack }) {
    if (!isServer) {
      const pglite = /[\\/]@electric-sql[\\/]pglite[\\/]/;
      // The WASM loader also contains a branch for Node, which the worker never uses.
      config.plugins.push(new webpack.IgnorePlugin({ resourceRegExp: /^node:module$/, contextRegExp: pglite }));
      config.module.rules.push({ test: /\.(wasm|data)$/, include: pglite, type: 'asset/resource' });
    }
    return config;
  },
  outputFileTracingRoot: __dirname,
};

export default nextConfig;
