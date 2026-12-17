import express, { NextFunction, Request, Response } from "express";
import { AppContext } from "./app-context";
import { loadSession } from "./auth/require-role";
import { AppError } from "./errors";
import { adminRoutes } from "./routes/admin-routes";
import { authRoutes } from "./routes/auth-routes";
import { studentRoutes } from "./routes/student-routes";

/** Refuses other hosts (DNS rebinding) and cross-origin requests (CSRF, alongside SameSite=Strict). */
function sameOriginOnly(allowedHosts: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const host = (req.get("host") ?? "").toLowerCase();
    const name = host.replace(/:\d+$/, "");
    if (!allowedHosts.includes(name)) {
      res.status(403).json({ code: "HOST_NOT_ALLOWED", message: "Chỉ hỗ trợ truy cập từ máy này." });
      return;
    }
    const origin = req.get("origin");
    if (origin && origin.toLowerCase() !== `http://${host}` && origin.toLowerCase() !== `https://${host}`) {
      res.status(403).json({ code: "CROSS_ORIGIN", message: "Không cho phép truy cập khác nguồn." });
      return;
    }
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Cache-Control", "no-store");
    next();
  };
}

export function createApp(ctx: AppContext) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", false);
  app.use("/api", sameOriginOnly(ctx.config.allowedHosts));
  app.use("/api", express.json({ limit: "16kb" }));
  app.use("/api", loadSession(ctx.sessions));

  app.get("/api/health", async (_req, res) => {
    res.json({ ok: true, cardService: await ctx.card.healthy() });
  });
  app.use("/api", authRoutes(ctx));
  app.get("/api/devices", async (_req, res) => {
    if (!res.locals.session) throw new AppError(401, "UNAUTHENTICATED", "Hãy đăng nhập.");
    res.json(await ctx.devices.list({ includeArchived: false }));
  });
  app.use("/api/admin", adminRoutes(ctx));
  app.use("/api/student", studentRoutes(ctx));
  app.use("/api", (_req, res) => {
    res.status(404).json({ code: "NOT_FOUND", message: "Không có API này." });
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof AppError) {
      res.status(error.status).json({ code: error.code, message: error.message });
      return;
    }
    const status = (error as { status?: number; type?: string }).status;
    if (status && status >= 400 && status < 500) {
      // body-parser errors: malformed JSON, too large. Its message may quote the body, so it is dropped.
      res.status(status).json({ code: "BAD_REQUEST", message: "Yêu cầu không hợp lệ." });
      return;
    }
    console.error("Unhandled API error:", (error as Error)?.name ?? typeof error, (error as Error)?.message);
    res.status(500).json({ code: "INTERNAL", message: "Lỗi hệ thống. Vui lòng thử lại." });
  });
  return app;
}
