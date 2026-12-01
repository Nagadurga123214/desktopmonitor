
import { createClient } from "@supabase/supabase-js";

const rawUrl = import.meta.env.VITE_SUPABASE_URL;
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

const supabaseConfigured = Boolean(
  rawUrl && supabasePublishableKey
);

if (!supabaseConfigured) {
  console.warn(
    "Supabase is not configured. Supabase-dependent features are unavailable."
  );
}

const supabaseUrl = (
  rawUrl || "http://127.0.0.1:54321"
).replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");

export const supabase = createClient(
  supabaseUrl,
  supabasePublishableKey || "supabase-not-configured"
);

export async function checkSupabaseConnection() {
  if (!supabaseConfigured) {
    return {
      status: "Not configured",
      statusCode: null,
      message: "Supabase credentials are not configured.",
      latencyMs: 0,
    };
  }

  const startTime = performance.now();

  try {
    const response = await fetch(
      `${supabaseUrl}/auth/v1/health`,
      {
        method: "GET",
        headers: {
          apikey: supabasePublishableKey,
        },
      }
    );

    const latencyMs = Math.round(performance.now() - startTime);

    if (!response.ok) {
      return {
        status: "Failed",
        statusCode: response.status,
        message: `HTTP error ${response.status}`,
        latencyMs,
      };
    }

    const data = await response.json();

    return {
      status: "Connected",
      statusCode: response.status,
      service: data?.name || "GoTrue Auth Service",
      version: data?.version || "Unknown",
      description: data?.description || "Supabase Auth Gateway",
      latencyMs,
    };
  } catch (error) {
    return {
      status: "Failed",
      statusCode: null,
      message: error instanceof Error
        ? error.message
        : "Network request failed",
      latencyMs: Math.round(performance.now() - startTime),
    };
  }
}
