/** Keep the development preview and repository instructions in the project's control. */

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  agentRules: false,
  // The dev server serves its live-reload and hydration resources only to localhost by default;
  // without this, a page opened at 127.0.0.1 renders but never becomes interactive.
  allowedDevOrigins: ["127.0.0.1"],
};

export default nextConfig;
