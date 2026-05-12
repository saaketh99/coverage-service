// src/config.ts
import * as dotenv from "dotenv";
dotenv.config();

function required(key: string): string {
  const v = process.env[key];
  if (!v) throw new Error(`Missing required env var: ${key}`);
  return v;
}

function optional(key: string, fallback: string): string {
  return process.env[key] ?? fallback;
}

export const config = {
  service: {
    name:    "ondl-coverage-service",
    version: "1.0.0",
    port:    parseInt(optional("PORT", "3000"), 10),
    env:     optional("NODE_ENV", "development"),
  },
  db: {
    host:           required("DB_HOST"),
    port:           parseInt(optional("DB_PORT", "5432"), 10),
    database:       required("DB_NAME"),
    user:           required("DB_USER"),
    password:       required("DB_PASSWORD"),
    maxConnections: parseInt(optional("DB_MAX_CONNECTIONS", "10"), 10),
    ssl:            optional("DB_SSL", "false") === "true",
  },
} as const;
