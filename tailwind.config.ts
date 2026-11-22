import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: "#1B2021",
        paper: "#F7F5F0",
        slate: {
          DEFAULT: "#4B5563",
          light: "#8A8F98",
        },
        line: "#DDD8CE",
        accent: {
          DEFAULT: "#2F6F4E",
          dim: "#E7EFE9",
          deep: "#1F4E36",
        },
        warn: "#B45309",
        danger: "#B3261E",
      },
      fontFamily: {
        // Swap these for next/font/google (Fraunces / Inter) once deployed
        // somewhere with normal outbound internet access -- see README.
        display: ["Georgia", "Cambria", "Times New Roman", "serif"],
        sans: [
          "-apple-system",
          "Segoe UI",
          "ui-sans-serif",
          "system-ui",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};

export default config;
