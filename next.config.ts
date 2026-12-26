import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  // The portable renderer and workspace are local runtime data, never app bundles.
  outputFileTracingExcludes: {
    '/*': ['./.orson/**/*', './production/cache/**/*', './.venv/**/*', './.render-env/**/*'],
  },
  transpilePackages: ['three'],
};

export default nextConfig;
