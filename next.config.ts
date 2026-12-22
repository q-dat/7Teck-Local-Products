import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["sharp"],
  productionBrowserSourceMaps: false,
  turbopack: {},
  webpack(config, { dev, isServer }) {
    if (dev) {
      config.devtool = false;
    }

    if (isServer) {
      const externals = config.externals;

      if (Array.isArray(externals)) {
        externals.push("commonjs sharp");
      }
    }

    return config;
  },
  devIndicators: false,
  images: {
    formats: ["image/webp"],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
        pathname: "/**",
      },
    ],
  },
};

export default nextConfig;
