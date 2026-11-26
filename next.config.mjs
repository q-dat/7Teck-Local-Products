const nextConfig = {
  outputFileTracingIncludes: {
    "/api/extension/download": ["./lib/browser-extension/local-posting/**/*"],
    "/api/extension/product-gallery/download": [
      "./lib/browser-extension/product-gallery/**/*",
    ],
  },
};

export default nextConfig;
