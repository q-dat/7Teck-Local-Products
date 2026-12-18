import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  productionBrowserSourceMaps: false,
  turbopack: {},
  webpack(config, { dev }) {
    if (dev) config.devtool = false;
    return config;
  },
  devIndicators: false,
  images: {
    formats: ["image/webp"],
  },
};

export default nextConfig;
