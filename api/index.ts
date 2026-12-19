import type { IncomingMessage, ServerResponse } from "http";

// The app is loaded inside try/catch, so if something crashes at startup on Vercel
// you see the real reason in the browser instead of a blank "FUNCTION_INVOCATION_FAILED".
let handler: any = null;
let startupError = "";
try {
  handler = require("../src/app").app;
} catch (e: any) {
  startupError = String(e?.message || e).slice(0, 500);
  console.error("Startup failed:", e);
}

export default function (req: IncomingMessage, res: ServerResponse) {
  if (!handler) {
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        success: false,
        message: "Server failed to start",
        error: startupError,
      }),
    );
    return;
  }
  return handler(req, res);
}
