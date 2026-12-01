import { useEffect } from "react";
import { supabase } from "../lib/supabase";

export function useScreenshotUploader(user) {
  useEffect(() => {
    if (!user || !window.screenshotAPI) return;

    window.screenshotAPI.start();

    const off = window.screenshotAPI.onCaptured(async ({ data, capturedAt }) => {
      try {
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        const path = `${user.id}/${capturedAt.replace(/[:.]/g, "-")}.jpg`;

        const { error: upErr } = await supabase.storage
          .from("screenshots")
          .upload(path, bytes, { contentType: "image/jpeg" });
        if (upErr) throw upErr;

        const { error: dbErr } = await supabase.from("screenshots").insert({
          employee_id: user.id,
          file_path: path,
          captured_at: capturedAt,
        });
        if (dbErr) throw dbErr;

        console.log("Screenshot uploaded:", path);
      } catch (err) {
        console.error("Screenshot upload failed:", err);
      }
    });

    return () => {
      off();
      window.screenshotAPI.stop();
    };
   }, [user && user.id]);
}