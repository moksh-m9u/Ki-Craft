/** Keep the development preview and repository instructions in the project's control. */

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  agentRules: false,
};

export default nextConfig;
