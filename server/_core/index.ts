import "dotenv/config";
import compression from "compression";
import { shouldSkipCompression } from "./staticCache";
import express from "express";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerStorageProxy } from "./storageProxy";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { runScheduledBackup } from "../scheduledBackups";
import { runScheduledPaymentDueReminders } from "../scheduledPaymentDueReminders";
import { runScheduledCustomerReminders } from "../scheduledCustomerReminders";
import { registerGoogleDriveRoutes } from "../googleDriveRoutes";
import { serveStatic, setupVite } from "./vite";
import { ensureAdminFallbackPasswordSeed } from "../adminFallbackSeed";
import { receiveYengaPayWebhook } from "../yengaPayWebhookReceiver";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  const app = express();
  const server = createServer(app);
  app.disable("x-powered-by");
  // Réponses compressées (gzip/brotli) : page, scripts et données ~3 à 4 fois plus légers sur réseau mobile.
  app.use(compression({ filter: (req, res) => !shouldSkipCompression(res.getHeader("Content-Type")) && compression.filter(req, res) }));
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    // Caméra autorisée pour le site lui-même (scan des codes-barres), jamais pour un contenu intégré.
    res.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
    if (process.env.NODE_ENV === "production") {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    next();
  });
  // Webhook vérifié sur le corps brut : doit précéder les parseurs JSON globaux.
  app.post("/api/webhooks/yengapay", express.raw({ type: "application/json", limit: "128kb" }), receiveYengaPayWebhook);
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  registerStorageProxy(app);
  registerGoogleDriveRoutes(app);
  app.post("/api/scheduled/backup", runScheduledBackup);
  app.post("/api/scheduled/payment-due-reminders", runScheduledPaymentDueReminders);
  app.post("/api/scheduled/customer-reminders", runScheduledCustomerReminders);
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }
  await ensureAdminFallbackPasswordSeed();
  // Codes entreprise de connexion : attribués aux entreprises créées avant leur introduction.
  void (async () => {
    try {
      const { getDb } = await import("../db");
      const { ensureAllCompanyLoginCodes } = await import("../companyLogin");
      const db = await getDb();
      if (db) { const assigned = await ensureAllCompanyLoginCodes(db); if (assigned) console.info("[Company login] codes attribués", { assigned }); }
    } catch (error) { console.error("[Company login] attribution des codes impossible", error); }
  })();

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });
}

startServer().catch(console.error);
