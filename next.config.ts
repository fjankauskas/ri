
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["localhost", "127.0.0.1"],
  // Documentos para el contador: hasta 4 MB por archivo (límite de Vercel: 4,5 MB por envío).
  experimental: { serverActions: { bodySizeLimit: "4.5mb" } },
};

export default nextConfig;
